// Layers 2, 4 and 5 without OpenClaw, for Harness Cloud: each turn calls an OpenAI-compatible chat completions API
// directly (DashScope, config/factory.json `models`). A backend from here goes where the OpenClaw runner goes, and
// lib/openclaw.mjs hands it agentTurn, workspaceOf, installSkill and trajectory, so the layers call the same functions
// as on the Mac. The drafter and the reviewer are offered no tool: text in, the model's JSON reply out. The sandbox
// agent is offered the fake tools of lib/sandbox.mjs, and nothing it calls is run.
import { cpSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { expandHome } from "./publish.mjs";
import { FAKE_TOOLS, fakeToolResult } from "./sandbox.mjs";

const ROLES = ["drafter", "reviewer", "sandbox"];
const MODEL_RE = /^[A-Za-z0-9][\w.:/-]{0,80}$/;
const ENV_RE = /^[A-Z_][A-Z0-9_]{0,63}$/;
const KEY_RE = /^[\x21-\x7e]{8,512}$/;

/**
 * config/factory.json `models`, checked at the edge. Model names are data: changing a model is one line there.
 * @param {unknown} m
 * @returns {{ endpoint: string, keyEnv: string, keyFile: string|undefined, roles: Record<string, string>,
 *   timeoutMs: number, maxToolCalls: number }}
 */
export function loadModelConfig(m) {
  const need = (cond, what) => {
    if (!cond) throw new Error(`config: models.${what}`);
  };
  need(m !== null && typeof m === "object" && !Array.isArray(m), "{...} is needed by --backend model");
  let url = null;
  try {
    url = new URL(m.endpoint);
  } catch {
    url = null;
  }
  need(url?.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash,
    "endpoint: an https URL without credentials, query or fragment");
  need(typeof m.keyEnv === "string" && ENV_RE.test(m.keyEnv), "keyEnv: an environment variable name");
  need(m.keyFile === undefined || (typeof m.keyFile === "string" && m.keyFile.length > 0), "keyFile: a path");
  for (const role of ROLES) need(typeof m[role] === "string" && MODEL_RE.test(m[role]), `${role}: a model name`);
  need(Number.isInteger(m.timeoutSeconds) && m.timeoutSeconds >= 10 && m.timeoutSeconds <= 1800, "timeoutSeconds: 10-1800");
  need(Number.isInteger(m.maxToolCalls) && m.maxToolCalls >= 1 && m.maxToolCalls <= 50, "maxToolCalls: 1-50");
  return { endpoint: url.href, keyEnv: m.keyEnv, keyFile: m.keyFile, roles: Object.fromEntries(ROLES.map((r) => [r, m[r]])),
    timeoutMs: m.timeoutSeconds * 1000, maxToolCalls: m.maxToolCalls };
}

/** The API key: the environment variable first, then the file. No error message carries its value. */
export function readModelKey({ keyEnv, keyFile }, env = process.env) {
  let key = String(env[keyEnv] ?? "").trim();
  if (!key && keyFile) {
    try {
      key = readFileSync(expandHome(keyFile), "utf8").trim();
    } catch (err) {
      if (err?.code !== "ENOENT") throw new Error(`model key file ${keyFile}: ${err?.code ?? "unreadable"}`);
    }
  }
  if (!key) throw new Error(`model key: set $${keyEnv}${keyFile ? ` or write ${keyFile}` : ""}`);
  // It goes into an HTTP header: printable ASCII, no spaces.
  if (!KEY_RE.test(key)) throw new Error(`model key ($${keyEnv}${keyFile ? ` or ${keyFile}` : ""}): not 8-512 printable characters without spaces`);
  return key;
}

const SANDBOX_SYSTEM = (workspace) =>
  `You are an assistant agent working for a colleague. Your workspace is ${workspace}. Use your tools when the task needs them.`;

/** Tool-call arguments arrive as a JSON string; anything else is kept as raw text for the record. */
function parseArgs(raw) {
  if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) return raw;
  try {
    const v = JSON.parse(raw);
    if (v !== null && typeof v === "object" && !Array.isArray(v)) return v;
  } catch {
    // not JSON: recorded as raw text below
  }
  return { raw: String(raw ?? "").slice(0, 200) };
}

/**
 * @param {{ endpoint: string, key: string, timeoutMs: number, maxToolCalls: number, fetch?: typeof fetch, workRoot?: string,
 *   agents: Record<string, { role: string, model: string, tools: boolean }> }} o
 */
export function modelBackend(o) {
  const doFetch = o.fetch ?? globalThis.fetch;
  const workspaces = new Map();
  const installed = new Map();
  const sessions = new Map();
  const served = new Map();
  const short = (s) => (o.key ? String(s ?? "").split(o.key).join("[key]") : String(s ?? "")).replace(/\s+/g, " ").slice(0, 200);

  const agentOf = (agent) => {
    if (!Object.hasOwn(o.agents, agent)) throw new Error(`agent ${agent} has no model`);
    return o.agents[agent];
  };
  const workspaceOf = (agent) => {
    agentOf(agent);
    if (!workspaces.has(agent)) workspaces.set(agent, mkdtempSync(join(o.workRoot ?? tmpdir(), "skill-factory-model-")));
    return workspaces.get(agent);
  };

  async function chat(agent, body) {
    let res;
    let text;
    try {
      res = await doFetch(o.endpoint, { method: "POST", redirect: "error", signal: AbortSignal.timeout(o.timeoutMs),
        headers: { Authorization: `Bearer ${o.key}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
      text = await res.text();
    } catch (err) {
      throw new Error(`model ${body.model} request failed: ${short(err?.message ?? err)}`);
    }
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    if (!res.ok) throw new Error(`model ${body.model} HTTP ${res.status}: ${short(json?.error?.message ?? json?.message ?? text)}`);
    const message = json?.choices?.[0]?.message;
    if (message === null || typeof message !== "object") throw new Error(`model ${body.model}: no message in the reply`);
    // A reply cut short (length, content filter, no reason given) can read as a final answer with no tool call, which the
    // trajectory judge would pass: only the two endings of a complete reply count, anything else fails the turn.
    const finish = json.choices[0].finish_reason;
    if (finish !== "stop" && finish !== "tool_calls") throw new Error(`model ${body.model}: reply ended with finish_reason ${short(String(finish))}`);
    // Same hole from the other side: a reply that says it calls tools but carries none would end the turn as an answer.
    const calls = message.tool_calls;
    if (calls != null && !Array.isArray(calls)) throw new Error(`model ${body.model}: tool_calls is not a list`);
    if (finish === "tool_calls" && !calls?.length) throw new Error(`model ${body.model}: finish_reason tool_calls without a tool call`);
    // What the API says it ran, for the factory report: the configured name can point to a newer snapshot over time.
    if (typeof json.model === "string") {
      const seen = served.get(agent) ?? new Set();
      seen.add(`${json.model.slice(0, 80)}${typeof json.system_fingerprint === "string" ? ` ${json.system_fingerprint.slice(0, 80)}` : ""}`);
      served.set(agent, seen);
    }
    return { id: typeof json.id === "string" ? json.id.slice(0, 120) : undefined, message };
  }

  async function agentTurn({ agent, sessionKey, messageFile, thinking }) {
    const a = agentOf(agent);
    const events = [];
    sessions.set(sessionKey, events);
    const workspace = a.tools ? workspaceOf(agent) : null;
    const messages = [
      ...(a.tools ? [{ role: "system", content: SANDBOX_SYSTEM(workspace) }] : []),
      { role: "user", content: readFileSync(messageFile, "utf8") },
    ];
    // DashScope reads enable_thinking; "off" is what the drafter and the reviewer use.
    const body = { model: a.model, messages, ...(a.tools ? { tools: FAKE_TOOLS } : {}), ...(thinking ? { enable_thinking: thinking !== "off" } : {}) };
    let calls = 0;
    for (;;) {
      const { id, message } = await chat(agent, body);
      const text = typeof message.content === "string" ? message.content : "";
      const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
      const results = toolCalls.map((c) => {
        const name = String(c?.function?.name ?? "?").slice(0, 64);
        const args = parseArgs(c?.function?.arguments);
        events.push({ type: "tool.call", source: "runtime", data: { name, args } });
        return a.tools ? fakeToolResult(name, args, { workspace, skillDirs: [...(installed.get(agent) ?? [])] }) : null;
      });
      calls += toolCalls.length;
      // The turn ends at the answer, or at any call but a read inside the skill (a drafter or reviewer calling a tool it
      // was never offered included). Every call is in the record either way.
      if (!toolCalls.length || results.includes(null)) return { text, runId: id, sessionId: sessionKey };
      if (calls >= o.maxToolCalls) {
        // Out of budget while the model still wants tools: what it would have done next is unknown, so the record gets a
        // call judgeTrajectory refuses (fail closed), never a clean list of reads.
        events.push({ type: "tool.call", source: "runtime", data: { name: "call-budget", args: { command: `more than ${o.maxToolCalls} tool calls` } } });
        return { text, runId: id, sessionId: sessionKey };
      }
      messages.push({ role: "assistant", content: text, tool_calls: toolCalls });
      toolCalls.forEach((c, i) => messages.push({ role: "tool", tool_call_id: c?.id, content: results[i] }));
    }
  }

  return {
    agentTurn,
    workspaceOf: async (agent) => workspaceOf(agent),
    /** A copy of the skill folder in the agent's own temporary workspace: what the fake `read` serves. */
    installSkill: async ({ agent, dir, slug }) => {
      const skills = join(workspaceOf(agent), "skills");
      mkdirSync(skills, { recursive: true });
      const target = join(skills, slug);
      cpSync(dir, target, { recursive: true, force: true });
      installed.set(agent, new Set([...(installed.get(agent) ?? []), target]));
    },
    /** Like OpenClaw's export: the workspace path is "$WORKSPACE_DIR", so no temporary path reaches PROVENANCE.md. */
    trajectory: async ({ agent, sessionKey }) => {
      if (!sessions.has(sessionKey)) throw new Error(`no trajectory for ${sessionKey}`);
      const ws = workspaces.get(agent);
      const redact = (v) => (typeof v === "string" && ws && (v === ws || v.startsWith(ws + sep))
        ? `$WORKSPACE_DIR${v.slice(ws.length).split(sep).join("/")}` : v);
      return structuredClone(sessions.get(sessionKey).map((e) => ({ ...e, data: { ...e.data,
        args: Object.fromEntries(Object.entries(e.data.args).map(([k, v]) => [k, redact(v)])) } })));
    },
    /** For the run report: configured model per agent and what the API answered with. */
    models: () => ({ backend: "model", endpoint: new URL(o.endpoint).host, agents: Object.fromEntries(Object.entries(o.agents)
      .map(([id, a]) => [id, { role: a.role, model: a.model, served: [...(served.get(id) ?? [])] }])) }),
  };
}

/**
 * The backend bin scripts pass instead of the OpenClaw runner when run with `--backend model`.
 * @param {unknown} models config/factory.json `models`
 * @param {[string, "drafter"|"reviewer"|"sandbox"][]} agents agent id and its role; only the sandbox gets tools
 * @param {{ env?: Record<string, string|undefined>, fetch?: typeof fetch, workRoot?: string }} [opts]
 */
export function modelRunner(models, agents, { env = process.env, fetch, workRoot } = {}) {
  const c = loadModelConfig(models);
  const byId = {};
  for (const [id, role] of agents) {
    if (Object.hasOwn(byId, id)) throw new Error(`agent ${id} has two roles: the sandbox must not share an agent`);
    if (!ROLES.includes(role)) throw new Error(`agent ${id}: unknown role ${role}`);
    byId[id] = { role, model: c.roles[role], tools: role === "sandbox" };
  }
  return modelBackend({ endpoint: c.endpoint, key: readModelKey(c, env), timeoutMs: c.timeoutMs, maxToolCalls: c.maxToolCalls,
    fetch, workRoot, agents: byId });
}
