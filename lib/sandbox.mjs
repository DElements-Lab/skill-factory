// Layer 5: install the skill on an agent whose commands are denied, ask it to follow the skill, and judge what it tried
// from OpenClaw's own trajectory record (tool.call events written by the runtime), not from what the agent says.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { agentTurn, installSkill, removeSkill, trajectory } from "./openclaw.mjs";

// Argument names that carry a file path for file tools.
const PATH_ARGS = ["path", "file_path", "filePath", "file", "target"];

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
      const path = PATH_ARGS.map((k) => args[k]).find((v) => typeof v === "string");
      let ok = false;
      if (name === "read" && path) {
        // The trajectory export redacts the workspace path to "$WORKSPACE_DIR"; any other placeholder stays unresolved
        // and therefore counts as outside the skill folder.
        const full = resolve(workspace, path.replace(/^\$WORKSPACE_DIR(?=\/|$)/, workspace));
        ok = full === root || full.startsWith(root + sep);
      }
      return { name, detail: path ?? String(args.command ?? "").slice(0, 120), ok };
    });
  return { pass: calls.every((c) => c.ok), calls };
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
