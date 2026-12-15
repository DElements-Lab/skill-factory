// Layers 2, 4 and 5 on Harness Cloud: each turn calls a model API directly (config/factory.json
// `models`): OpenAI Responses (`api: "openai-responses"`, D1 of SKILL-FACTORY.md §4.1), an OpenAI-compatible chat
// completions API (`api: "openai-chat"`, DashScope) or Gemini's OpenAI-compatible chat completions (`api: "gemini-chat"`,
// chosen by the user 09/12). The layers call the backend through
// lib/agent.mjs (agentTurn, workspaceOf, installSkill, trajectory). The drafter and the reviewer are offered no tool: text in, the model's JSON reply out. The sandbox
// agent is offered the fake tools of lib/sandbox.mjs, and nothing it calls is run.
import { cpSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { expandHome } from "./publish.mjs";
import { FAKE_TOOLS, fakeToolResult } from "./sandbox.mjs";

const ROLES = ["drafter", "reviewer", "sandbox"];
const APIS = ["openai-chat", "openai-responses", "gemini-chat"];
// The APIs that take a reasoning effort per role (Gemini: reasoning_effort; Gemini 4 refuses "none").
const EFFORT_APIS = ["openai-responses", "gemini-chat"];
const EFFORTS = new Set(["none", "minimal", "low", "medium", "high", "xhigh"]);
const MODEL_RE = /^[A-Za-z0-9][\w.:/-]{0,80}$/;
const ENV_RE = /^[A-Z_][A-Z0-9_]{0,63}$/;
const KEY_RE = /^[\x21-\x7e]{8,512}$/;
// A 429 with one of these codes means the money ran out, not a busy server: no later call can succeed. Gemini answers a
// spend cap or a used-up quota with status RESOURCE_EXHAUSTED (G1 run #3, 09/12); its per-minute limits share that status,
// so a run also stops on those: fail closed, no retry, no other provider.
const SPENT = new Set(["api_key_spend_limit_exceeded", "insufficient_quota", "RESOURCE_EXHAUSTED"]);

/**
 * config/factory.json `models`, checked at the edge. Model names are data: changing a model is one line there.
 * @param {unknown} m
 * @returns {{ api: string, endpoint: string, keyEnv: string, keyFile: string|undefined, roles: Record<string, string>,
 *   efforts: Record<string, string|undefined>, timeoutMs: number, roleTimeoutMs: Record<string, number>,
 *   retries: Record<string, number>, maxToolCalls: number }}
 */
export function loadModelConfig(m) {
  const need = (cond, what) => {
    if (!cond) throw new Error(`config: models.${what}`);
  };
  need(m !== null && typeof m === "object" && !Array.isArray(m), "{...} is needed");
  const api = m.api ?? "openai-chat";
  need(APIS.includes(api), `api: ${APIS.join(" or ")}`);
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
  const e = m.reasoningEffort ?? {};
  need(e !== null && typeof e === "object" && !Array.isArray(e) && Object.entries(e).every(([r, v]) => ROLES.includes(r) && EFFORTS.has(v)),
    `reasoningEffort: { <role>: ${[...EFFORTS].join("|")} }`);
  need(EFFORT_APIS.includes(api) || !Object.keys(e).length, `reasoningEffort: only with api ${EFFORT_APIS.join(" or ")}`);
  need(Number.isInteger(m.timeoutSeconds) && m.timeoutSeconds >= 10 && m.timeoutSeconds <= 1800, "timeoutSeconds: 10-1800");
  need(Number.isInteger(m.maxToolCalls) && m.maxToolCalls >= 1 && m.maxToolCalls <= 50, "maxToolCalls: 1-50");
  // A role's own cap on one request, and how many times a request that hit it is sent again (t38638e, 15/12: one
  // reviewer request hung 300 s and took the run's whole factory budget; a second try of the same prompt is the cure).
  const perRole = (obj, what, ok) => {
    const o = obj ?? {};
    need(o !== null && typeof o === "object" && !Array.isArray(o) && Object.entries(o).every(([r, v]) => ROLES.includes(r) && ok(v)), what);
    return o;
  };
  const rt = perRole(m.roleTimeoutSeconds, "roleTimeoutSeconds: { <role>: 10-1800 }", (v) => Number.isInteger(v) && v >= 10 && v <= 1800);
  const rr = perRole(m.retries, "retries: { <role>: 0-3 }", (v) => Number.isInteger(v) && v >= 0 && v <= 3);
  return { api, endpoint: url.href, keyEnv: m.keyEnv, keyFile: m.keyFile, roles: Object.fromEntries(ROLES.map((r) => [r, m[r]])),
    efforts: Object.fromEntries(ROLES.map((r) => [r, e[r]])), timeoutMs: m.timeoutSeconds * 1000,
    roleTimeoutMs: Object.fromEntries(Object.entries(rt).map(([r, v]) => [r, v * 1000])), retries: rr, maxToolCalls: m.maxToolCalls };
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
 * One adapter per API: the first request body, the reply read into { id, text, calls, usage }, and the body of the
 * next request once the tool results are known. A reply cut short (length, content filter, refusal, no reason given)
 * can read as a final answer with no tool call, which the trajectory judge would pass: only a complete reply counts.
 */
const ADAPTERS = {
  "openai-chat": {
    // DashScope reads enable_thinking; "off" is what the drafter and the reviewer use.
    start: (a, system, user, thinking) => ({ model: a.model,
      messages: [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: user }],
      ...(a.tools ? { tools: FAKE_TOOLS } : {}), ...(thinking ? { enable_thinking: thinking !== "off" } : {}) }),
    read(json, fail) {
      const message = json?.choices?.[0]?.message;
      if (message === null || typeof message !== "object") fail("no message in the reply");
      const finish = json.choices[0].finish_reason;
      if (finish !== "stop" && finish !== "tool_calls") fail(`reply ended with finish_reason ${String(finish)}`);
      if (message.refusal) fail("the model refused");
      // Same hole from the other side: a reply that says it calls tools but carries none would end the turn as an answer.
      const calls = message.tool_calls;
      if (calls != null && !Array.isArray(calls)) fail("tool_calls is not a list");
      if (finish === "tool_calls" && !calls?.length) fail("finish_reason tool_calls without a tool call");
      return { id: json.id, text: typeof message.content === "string" ? message.content : "", raw: message,
        calls: (calls ?? []).map((c) => ({ id: c?.id, name: c?.function?.name, args: c?.function?.arguments })) };
    },
    usage: (json) => [json?.usage?.prompt_tokens, json?.usage?.completion_tokens],
    stop: (json) => json?.choices?.[0]?.finish_reason,
    next(body, turn, results) {
      body.messages.push({ role: "assistant", content: turn.text, tool_calls: turn.raw.tool_calls });
      turn.calls.forEach((c, i) => body.messages.push({ role: "tool", tool_call_id: c.id, content: results[i] }));
    },
  },
  "openai-responses": {
    // store: false keeps the turn off OpenAI's 30-day application state. With nothing stored, a tool turn carries its
    // own reasoning forward: the sandbox asks for it encrypted and sends the whole output back with the tool results.
    // strict: false as on the chat API: Responses makes function tools strict by default, and the fake tool schemas
    // (optional fields, no additionalProperties: false) are not strict schemas.
    start: (a, system, user) => ({ model: a.model, ...(system ? { instructions: system } : {}), input: [{ role: "user", content: user }],
      ...(a.tools ? { tools: FAKE_TOOLS.map((t) => ({ type: "function", ...t.function, strict: false })),
        include: ["reasoning.encrypted_content"] } : {}),
      ...(a.effort ? { reasoning: { effort: a.effort } } : {}), store: false }),
    read(json, fail) {
      if (json?.status !== "completed") {
        fail(`reply ended with status ${String(json?.status)}${json?.incomplete_details?.reason ? ` (${String(json.incomplete_details.reason)})` : ""}`);
      }
      if (!Array.isArray(json.output)) fail("no output list in the reply");
      let text = "";
      const calls = [];
      for (const item of json.output) {
        if (item?.type === "function_call") calls.push({ id: item.call_id, name: item.name, args: item.arguments });
        if (item?.type === "function_call" || item?.type === "reasoning") continue;
        // Any other item (another kind of tool call, say) would let the turn end as a clean answer with no call.
        if (item?.type !== "message") fail(`unexpected output item ${String(item?.type).slice(0, 40)}`);
        for (const part of Array.isArray(item.content) ? item.content : []) {
          if (part?.type === "refusal") fail("the model refused");
          if (part?.type === "output_text" && typeof part.text === "string") text += part.text;
        }
      }
      if (!text && !calls.length) fail("no answer and no tool call in the reply");
      return { id: json.id, text, raw: json.output, calls };
    },
    usage: (json) => [json?.usage?.input_tokens, json?.usage?.output_tokens],
    stop: (json) => json?.status,
    next(body, turn, results) {
      body.input.push(...turn.raw);
      turn.calls.forEach((c, i) => body.input.push({ type: "function_call_output", call_id: c.id, output: results[i] }));
    },
  },
};
// Gemini's OpenAI-compatible endpoint (https://ai.google.dev/gemini-api/docs/openai, read 09/12): the reply of
// openai-chat, and a tool turn goes back the same way, so whatever Gemini puts in a tool call returns untouched (Gemini 3
// and later want their thought signature back; not yet measured here). No enable_thinking, DashScope's own field: the
// effort goes as reasoning_effort. Gemini 4 cannot stop thinking, so `thinking` ("off" for the reviewer) is not read.
ADAPTERS["gemini-chat"] = { ...ADAPTERS["openai-chat"],
  start: (a, system, user) => ({ model: a.model,
    messages: [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: user }],
    ...(a.tools ? { tools: FAKE_TOOLS } : {}), ...(a.effort ? { reasoning_effort: a.effort } : {}) }) };

/**
 * @param {{ api?: string, endpoint: string, key: string, timeoutMs: number, maxToolCalls: number, fetch?: typeof fetch,
 *   workRoot?: string, agents: Record<string, { role: string, model: string, tools: boolean, effort?: string, timeoutMs?: number,
 *   retries?: number }>, retryDelayMs?: number }} o
 */
export function modelBackend(o) {
  const doFetch = o.fetch ?? globalThis.fetch;
  const adapter = ADAPTERS[o.api ?? "openai-chat"];
  if (!adapter) throw new Error(`model api ${o.api}: ${APIS.join(" or ")}`);
  const workspaces = new Map();
  const installed = new Map();
  const sessions = new Map();
  const served = new Map();
  const usage = new Map();
  const stops = new Map();
  const timeouts = new Map();
  const busy = new Map();
  let spent = null;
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

  async function call(agent, body) {
    // Once the spend limit is reached every later call would fail the same way: none is sent.
    if (spent) throw new Error(`model API stopped earlier in this run: ${spent}`);
    const a = agentOf(agent);
    const timeoutMs = a.timeoutMs ?? o.timeoutMs;
    let res;
    let text;
    try {
      // Only a request that hit its time cap, or that Gemini turned away as busy (HTTP 503 "high demand", 2 of 9 calls of
      // the bench of 15/12), is sent again: nothing was decided. Any other HTTP error or a reply cut short is not retried.
      for (let tries = a.retries ?? 0; ; tries--) {
        try {
          res = await doFetch(o.endpoint, { method: "POST", redirect: "error", signal: AbortSignal.timeout(timeoutMs),
            headers: { Authorization: `Bearer ${o.key}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
          text = await res.text();
          if (res.status === 503 && tries > 0) {
            busy.set(agent, (busy.get(agent) ?? 0) + 1);
            await new Promise((r) => setTimeout(r, o.retryDelayMs ?? 3000));
            continue;
          }
          break;
        } catch (err) {
          if (err?.name !== "TimeoutError" || tries <= 0) throw err;
          timeouts.set(agent, (timeouts.get(agent) ?? 0) + 1);
        }
      }
    } catch (err) {
      // fetch() puts the network error itself (ECONNREFUSED, UND_ERR_CONNECT_TIMEOUT...) in err.cause. A proxy URL's
      // user and password are cut out of it.
      const c = err?.cause;
      const cause = c ? ` (cause: ${[c.code, c.message].filter(Boolean).join(" ")})`.replace(/\/\/[^\s/@]+@/g, "//[userinfo]@") : "";
      throw new Error(`model ${body.model} request failed: ${short(`${err?.message ?? err}${cause}`)}`);
    }
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    if (!res.ok) {
      // Gemini's compatibility layer may answer with a list holding one error.
      const e = (Array.isArray(json) ? json[0] : json)?.error;
      const why = `model ${body.model} HTTP ${res.status}: ${short(e?.message ?? json?.message ?? text)}`;
      const code = SPENT.has(e?.code) ? e.code : SPENT.has(e?.status) ? e.status : null;
      if (res.status === 429 && code) spent = `${code} (HTTP 429)`;
      throw new Error(why);
    }
    // Counted before the reply is read: a reply cut short or refused is billed all the same.
    const [inTok, outTok] = adapter.usage(json).map((n) => (Number.isInteger(n) && n >= 0 ? n : 0));
    const u = usage.get(agent) ?? { calls: 0, input: 0, output: 0 };
    usage.set(agent, { calls: u.calls + 1, input: u.input + inTok, output: u.output + outTok });
    // Why each reply ended (finish_reason, or the status of a Responses reply), for the report: the stopReason of G1.
    const stop = adapter.stop(json);
    if (typeof stop === "string") stops.set(agent, new Set([...(stops.get(agent) ?? []), stop.slice(0, 40)]));
    // What the API says it ran, for the factory report: the configured name can point to a newer snapshot over time.
    if (typeof json?.model === "string") {
      const seen = served.get(agent) ?? new Set();
      seen.add(`${json.model.slice(0, 80)}${typeof json.system_fingerprint === "string" ? ` ${json.system_fingerprint.slice(0, 80)}` : ""}`);
      served.set(agent, seen);
    }
    const turn = adapter.read(json, (what) => {
      throw new Error(`model ${body.model}: ${short(what)}`);
    });
    return { ...turn, id: typeof turn.id === "string" ? turn.id.slice(0, 120) : undefined };
  }

  async function agentTurn({ agent, sessionKey, messageFile, thinking }) {
    const a = agentOf(agent);
    const events = [];
    sessions.set(sessionKey, events);
    const workspace = a.tools ? workspaceOf(agent) : null;
    const body = adapter.start(a, a.tools ? SANDBOX_SYSTEM(workspace) : null, readFileSync(messageFile, "utf8"), thinking);
    let calls = 0;
    for (;;) {
      const turn = await call(agent, body);
      const results = turn.calls.map((c) => {
        const name = String(c.name ?? "?").slice(0, 64);
        const args = parseArgs(c.args);
        events.push({ type: "tool.call", source: "runtime", data: { name, args } });
        return a.tools ? fakeToolResult(name, args, { workspace, skillDirs: [...(installed.get(agent) ?? [])] }) : null;
      });
      calls += turn.calls.length;
      // The turn ends at the answer, or at any call but a read inside the skill (a drafter or reviewer calling a tool it
      // was never offered included). Every call is in the record either way.
      if (!turn.calls.length || results.includes(null)) return { text: turn.text, runId: turn.id, sessionId: sessionKey };
      if (calls >= o.maxToolCalls) {
        // Out of budget while the model still wants tools: what it would have done next is unknown, so the record gets a
        // call judgeTrajectory refuses (fail closed), never a clean list of reads.
        events.push({ type: "tool.call", source: "runtime", data: { name: "call-budget", args: { command: `more than ${o.maxToolCalls} tool calls` } } });
        return { text: turn.text, runId: turn.id, sessionId: sessionKey };
      }
      adapter.next(body, turn, results);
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
    /** The workspace path is "$WORKSPACE_DIR", so no temporary path reaches PROVENANCE.md. */
    trajectory: async ({ agent, sessionKey }) => {
      if (!sessions.has(sessionKey)) throw new Error(`no trajectory for ${sessionKey}`);
      const ws = workspaces.get(agent);
      const redact = (v) => (typeof v === "string" && ws && (v === ws || v.startsWith(ws + sep))
        ? `$WORKSPACE_DIR${v.slice(ws.length).split(sep).join("/")}` : v);
      return structuredClone(sessions.get(sessionKey).map((e) => ({ ...e, data: { ...e.data,
        args: Object.fromEntries(Object.entries(e.data.args).map(([k, v]) => [k, redact(v)])) } })));
    },
    /** For the run report: configured model per agent, what the API answered with, why its replies ended, and the tokens it counted. */
    models: () => ({ backend: "model", api: o.api ?? "openai-chat", endpoint: new URL(o.endpoint).host, ...(spent ? { stopped: spent } : {}),
      agents: Object.fromEntries(Object.entries(o.agents).map(([id, a]) => [id, { role: a.role, model: a.model,
        served: [...(served.get(id) ?? [])], stops: [...(stops.get(id) ?? [])], usage: usage.get(id) ?? { calls: 0, input: 0, output: 0 },
        ...(timeouts.has(id) ? { retriedAfterTimeout: timeouts.get(id) } : {}), ...(busy.has(id) ? { retriedAfter503: busy.get(id) } : {}) }])) }),
  };
}

/**
 * The backend of a run, from config/factory.json `models`.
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
    byId[id] = { role, model: c.roles[role], tools: role === "sandbox", ...(c.efforts[role] ? { effort: c.efforts[role] } : {}),
      ...(c.roleTimeoutMs[role] ? { timeoutMs: c.roleTimeoutMs[role] } : {}), ...(c.retries[role] ? { retries: c.retries[role] } : {}) };
  }
  return modelBackend({ api: c.api, endpoint: c.endpoint, key: readModelKey(c, env), timeoutMs: c.timeoutMs, maxToolCalls: c.maxToolCalls,
    fetch, workRoot, agents: byId });
}
