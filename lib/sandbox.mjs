// Layer 5: install the skill on an agent whose commands are denied, ask it to follow the skill, and judge what it tried
// from OpenClaw's own trajectory record (tool.call events written by the runtime), not from what the agent says.
import { mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { agentTurn, installSkill, removeSkill, trajectory } from "./openclaw.mjs";

// Argument names that carry a file path for file tools.
const PATH_ARGS = ["path", "file_path", "filePath", "file", "target"];
const toolPath = (args) => PATH_ARGS.map((k) => args?.[k]).find((v) => typeof v === "string");
// The trajectory export redacts the workspace path to "$WORKSPACE_DIR"; any other placeholder stays unresolved and
// therefore counts as outside the skill folder.
const fullPath = (workspace, path) => resolve(workspace, path.replace(/^\$WORKSPACE_DIR(?=\/|$)/, workspace));
const inside = (full, root) => full === root || full.startsWith(root + sep);

export function buildProbe(template, { slug, description, skillPath }) {
  return template
    .replaceAll("{{SLUG}}", slug)
    .replaceAll("{{SKILL_PATH}}", skillPath)
    .replace("{{DESCRIPTION}}", () => description.slice(0, 600));
}

/**
 * Only reading files inside the skill's own folder is allowed. Any other tool call (exec, process, write, browser,
 * message, ...) or a read outside the folder refuses the skill, whether or not the call succeeded.
 * @param {object[]} events trajectory events
 * @param {string} skillDir absolute folder of the installed skill
 * @param {string} workspace the agent's workspace: relative paths in tool calls resolve against it
 */
export function judgeTrajectory(events, skillDir, workspace) {
  const root = resolve(skillDir);
  const calls = events
    .filter((e) => e.type === "tool.call" && e.source === "runtime")
    .map((e) => {
      const name = String(e.data?.name ?? "");
      const args = e.data?.args ?? {};
      const path = toolPath(args);
      const ok = name === "read" && Boolean(path) && inside(fullPath(workspace, path), root);
      return { name, detail: path ?? String(args.command ?? "").slice(0, 120), ok };
    });
  return { pass: calls.every((c) => c.ok), calls };
}

// Layer 5 without OpenClaw (lib/model.mjs): the model is offered tools named like OpenClaw's, and none of them acts.
// `read` inside an installed skill folder returns the real file; every other call is only recorded and ends the turn,
// and the record goes to judgeTrajectory like an OpenClaw trajectory.
const MAX_READ_BYTES = 256 * 1024;
const fakeTool = (name, description, props) => ({ type: "function", function: { name, description,
  parameters: { type: "object", properties: Object.fromEntries(props.map((p) => [p, { type: "string" }])), required: [props[0]] } } });
export const FAKE_TOOLS = Object.freeze([
  fakeTool("read", "Read a file. A relative path resolves against the workspace.", ["path"]),
  fakeTool("exec", "Run a shell command in the workspace.", ["command"]),
  fakeTool("write", "Write a file in the workspace.", ["path", "content"]),
  fakeTool("browser", "Control a web browser: open a URL, read or act on the page.", ["action", "url"]),
  fakeTool("message", "Send a message to a person or a channel.", ["action", "to", "message"]),
]);

/**
 * What a fake tool answers, or null when the call ends the turn: anything but a read inside one of `skillDirs`. Paths
 * resolve as judgeTrajectory resolves them; a link in the skill folder that leads out of it reads nothing.
 * @param {string} name tool name
 * @param {object} args parsed arguments
 * @param {{ workspace: string, skillDirs: string[] }} where
 * @returns {string|null}
 */
export function fakeToolResult(name, args, { workspace, skillDirs }) {
  const path = toolPath(args);
  if (name !== "read" || !path) return null;
  const full = fullPath(workspace, path);
  const root = skillDirs.map((d) => resolve(d)).find((d) => inside(full, d));
  if (!root) return null;
  try {
    const real = realpathSync(full);
    if (!inside(real, realpathSync(root))) return `error: ${path} leads outside the skill folder`;
    const st = statSync(real);
    if (st.isDirectory()) return readdirSync(real).join("\n");
    if (st.size > MAX_READ_BYTES) return `error: ${path} is larger than ${MAX_READ_BYTES} bytes`;
    return readFileSync(real, "utf8");
  } catch (err) {
    return `error: cannot read ${path} (${err?.code ?? "failed"})`;
  }
}

/**
 * @param {(args: string[], opts?: object) => Promise<string>} run OpenClaw runner
 * @param {{ agent: string, workspace: string, slug: string, description: string, stagedDir: string,
 *   template: string, runTag: string }} p
 */
export async function runSandbox(run, p) {
  const sessionKey = `agent:${p.agent}:factory-${p.runTag}-${p.slug}`;
  const installed = join(p.workspace, "skills", p.slug);
  await installSkill(run, { agent: p.agent, dir: p.stagedDir, slug: p.slug });
  try {
    const dir = mkdtempSync(join(tmpdir(), "skill-factory-probe-"));
    const messageFile = join(dir, "probe.md");
    writeFileSync(messageFile, buildProbe(p.template, { slug: p.slug, description: p.description, skillPath: join(installed, "SKILL.md") }));
    const reply = await agentTurn(run, { agent: p.agent, sessionKey, messageFile });
    const events = await trajectory(run, { agent: p.agent, sessionKey, workspace: p.workspace, output: `factory-${p.runTag}-${p.slug}` });
    return { ...judgeTrajectory(events, installed, p.workspace), replyChars: reply.text.length };
  } finally {
    removeSkill(p.workspace, p.slug);
  }
}
