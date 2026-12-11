// Thin wrapper over the OpenClaw CLI. Commands run through execFile (no shell), so nothing from a skill can become shell
// syntax. Every function takes the runner as a parameter, so tests replace OpenClaw with a fake.
import { execFile } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { SLUG_RE } from "../lib/skillfile.mjs";

const SESSION_KEY_RE = /^agent:[a-z0-9_-]{1,64}:[A-Za-z0-9._-]{1,120}$/;

// A backend from lib/model.mjs (Harness Cloud) stands where the runner goes: the same checks run here, then the call
// goes to the model API instead of the OpenClaw CLI.
const backendOf = (run) => (typeof run?.agentTurn === "function" ? run : null);

/** Default runner: the OpenClaw binary from $OPENCLAW (set by harness-oss/openclaw-env.sh) or PATH. */
export function cliRunner({ binary = process.env.OPENCLAW || "openclaw", timeoutMs = 10 * 60 * 1000 } = {}) {
  return (args, opts = {}) => new Promise((resolvePromise, reject) => {
    execFile(binary, args, { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, cwd: opts.cwd }, (err, stdout, stderr) => {
      if (err) reject(new Error(`openclaw ${args[0]} ${args[1] ?? ""} failed: ${String(stderr || err.message).slice(-400)}`));
      else resolvePromise(stdout);
    });
  });
}

/**
 * The JSON value OpenClaw printed. Notice lines such as "[state/agent-db] ..." can come before or after it, so the first
 * line-start span that parses as a whole wins. Outputs are a few KB, so trying spans is cheap.
 */
export function parseJsonOutput(stdout) {
  const lines = stdout.split("\n");
  for (let start = 0; start < lines.length; start++) {
    if (!/^\s*[[{]/.test(lines[start])) continue;
    for (let end = lines.length; end > start; end--) {
      try {
        return JSON.parse(lines.slice(start, end).join("\n"));
      } catch {
        // not a complete JSON value over this span; try a shorter one
      }
    }
  }
  throw new Error("no JSON in OpenClaw output");
}

const THINKING_LEVELS = new Set(["off", "minimal", "low", "medium", "high"]);

/**
 * One agent turn. The message travels in a file, never on the command line. Nothing is delivered to a chat channel.
 * `thinking` lowers the reasoning budget for this turn only (a reasoning model can spend its whole output limit
 * thinking and cut the answer short); the model's global configuration is left alone.
 */
export async function agentTurn(run, { agent, sessionKey, messageFile, thinking }) {
  if (!SESSION_KEY_RE.test(sessionKey)) throw new Error(`bad session key: ${sessionKey}`);
  if (thinking !== undefined && !THINKING_LEVELS.has(thinking)) throw new Error(`bad thinking level: ${thinking}`);
  if (backendOf(run)) return backendOf(run).agentTurn({ agent, sessionKey, messageFile, thinking });
  const args = ["agent", "--agent", agent, "--session-key", sessionKey, "--message-file", messageFile, "--json"];
  if (thinking) args.push("--thinking", thinking);
  const out = parseJsonOutput(await run(args));
  if (out.status !== "ok") throw new Error(`agent ${agent} turn status ${out.status}`);
  const text = (out.result?.payloads ?? []).map((p) => p.text ?? "").join("\n");
  return { text, runId: out.runId, sessionId: out.result?.meta?.agentMeta?.sessionId };
}

/** Workspace directory of an agent, from `openclaw agents list --json`. */
export async function workspaceOf(run, agent) {
  if (backendOf(run)) return backendOf(run).workspaceOf(agent);
  const listed = parseJsonOutput(await run(["agents", "list", "--json"]));
  const agents = Array.isArray(listed) ? listed : listed.agents ?? [];
  const found = agents.find((a) => a.id === agent);
  if (!found?.workspace) throw new Error(`agent ${agent} has no workspace`);
  return found.workspace;
}

export async function installSkill(run, { agent, dir, slug }) {
  if (!SLUG_RE.test(slug)) throw new Error(`bad slug: ${slug}`);
  if (backendOf(run)) return backendOf(run).installSkill({ agent, dir, slug });
  await run(["skills", "install", dir, "--agent", agent, "--as", slug, "--force"]);
}

/** Remove a skill folder from an agent workspace (what skills-sync does), refusing anything outside <workspace>/skills. */
export function removeSkill(workspace, slug) {
  if (!SLUG_RE.test(slug)) throw new Error(`bad slug: ${slug}`);
  const skills = resolve(workspace, "skills");
  const target = resolve(skills, slug);
  if (!target.startsWith(skills + sep)) throw new Error(`refusing to remove outside ${skills}`);
  if (existsSync(target)) rmSync(target, { recursive: true, force: true });
}

/** Runtime trajectory events of one session (tool calls and results as recorded by OpenClaw, not as told by the agent). */
export async function trajectory(run, { agent, sessionKey, workspace, output }) {
  if (!SESSION_KEY_RE.test(sessionKey)) throw new Error(`bad session key: ${sessionKey}`);
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(output)) throw new Error(`bad export name: ${output}`);
  if (backendOf(run)) return backendOf(run).trajectory({ agent, sessionKey, workspace, output });
  await run(["sessions", "export-trajectory", "--agent", agent, "--session-key", sessionKey, "--output", output, "--workspace", workspace, "--json"], { cwd: workspace });
  const file = join(workspace, ".openclaw", "trajectory-exports", output, "events.jsonl");
  return readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}
