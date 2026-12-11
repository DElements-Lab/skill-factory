// One agent turn of layers 2, 4 and 5, on the backend of lib/model.mjs (a model API). These functions are the checks in
// front of it, the same for every layer; tests pass a fake backend with the same four methods.
import { existsSync, rmSync } from "node:fs";
import { resolve, sep } from "node:path";
import { SLUG_RE } from "./skillfile.mjs";

const SESSION_KEY_RE = /^agent:[a-z0-9_-]{1,64}:[A-Za-z0-9._-]{1,120}$/;
const THINKING_LEVELS = new Set(["off", "minimal", "low", "medium", "high"]);

/** One agent turn. The message travels in a file. `thinking` sets the reasoning budget of this turn only. */
export async function agentTurn(backend, { agent, sessionKey, messageFile, thinking }) {
  if (!SESSION_KEY_RE.test(sessionKey)) throw new Error(`bad session key: ${sessionKey}`);
  if (thinking !== undefined && !THINKING_LEVELS.has(thinking)) throw new Error(`bad thinking level: ${thinking}`);
  return backend.agentTurn({ agent, sessionKey, messageFile, thinking });
}

/** Workspace directory of an agent. */
export async function workspaceOf(backend, agent) {
  return backend.workspaceOf(agent);
}

export async function installSkill(backend, { agent, dir, slug }) {
  if (!SLUG_RE.test(slug)) throw new Error(`bad slug: ${slug}`);
  await backend.installSkill({ agent, dir, slug });
}

/** Remove a skill folder from an agent workspace, refusing anything outside <workspace>/skills. */
export function removeSkill(workspace, slug) {
  if (!SLUG_RE.test(slug)) throw new Error(`bad slug: ${slug}`);
  const skills = resolve(workspace, "skills");
  const target = resolve(skills, slug);
  if (!target.startsWith(skills + sep)) throw new Error(`refusing to remove outside ${skills}`);
  if (existsSync(target)) rmSync(target, { recursive: true, force: true });
}

/** Trajectory events of one session: the tool calls as the backend recorded them, not as the agent tells them. */
export async function trajectory(backend, { agent, sessionKey }) {
  if (!SESSION_KEY_RE.test(sessionKey)) throw new Error(`bad session key: ${sessionKey}`);
  return backend.trajectory({ agent, sessionKey });
}
