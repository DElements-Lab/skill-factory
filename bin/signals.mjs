#!/usr/bin/env node
// sf_signals: the counts the department Macs send, checked and kept on the branch `data/signals` (docs/signals.md).
// The payload is read from the environment only ($SF_PAYLOAD, base64url): never an argument, never printed.
// Usage: node bin/signals.mjs check
//          decode and check; prints how many names and sessions each day holds. No network, no token.
//        node bin/signals.mjs store --remote <url> --work <dir>
//          check again, then commit the changed files to the branch and push (plain push; the branch is started as an
//          orphan when the remote has none). When another run pushed first, the whole step is done once more on the new
//          branch. At most config maxRunsPerDay commits a UTC day. git logs in through GIT_ASKPASS, set by the caller.
// Exit: 0 done or nothing new, 1 refused or failed, 2 usage.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { decodePayload, loadSignalsConfig, writeDays } from "../lib/signals.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BOT = ["-c", "user.name=skill-factory-bot", "-c", "user.email=skill-factory-bot@users.noreply.github.com"];
const USAGE = "usage: signals.mjs check | store --remote <url> --work <dir>   (payload in $SF_PAYLOAD)";

/** git without prompts, helpers or symlinks (the branch is data). Returns { status, out, err }. */
export function git(args, cwd) {
  const r = spawnSync("git", ["-c", "credential.helper=", "-c", "core.symlinks=false", "-c", "core.autocrlf=false", ...args],
    { cwd, encoding: "utf8", timeout: 120_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", SF_PAYLOAD: "" } });
  if (r.error) throw new Error(`git ${args[0]}: ${r.error.code ?? r.error.message}`);
  return { status: r.status, out: r.stdout, err: r.stderr.trim().slice(-300) };
}
function must(args, cwd) {
  const r = git(args, cwd);
  if (r.status !== 0) throw new Error(`git ${args.find((a) => /^[a-z]/.test(a) && !a.includes("="))} failed: ${r.err}`);
  return r.out;
}

/**
 * Commit and push the days. `beforePush` is for tests (another run getting in between).
 * @returns {{ result: "pushed"|"unchanged", changed: string[], pruned: string[], runs: number, attempts: number }}
 */
export function store({ remote, work, days, config, now, beforePush = () => {} }) {
  const ref = `refs/heads/${config.branch}`;
  const dayStart = Math.floor(now / 86_400_000) * 86_400;
  mkdirSync(work, { recursive: true });
  let last;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const dir = join(work, `branch-${attempt}`);
    const there = git(["ls-remote", "--exit-code", "--heads", remote, ref]);
    if (![0, 2].includes(there.status)) throw new Error(`git ls-remote failed: ${there.err}`); // 2: no such branch
    let runs = 0;
    if (there.status === 0) {
      must(["clone", "-q", "--depth", String(config.maxRunsPerDay + 1), "--single-branch", "--branch", config.branch, remote, dir]);
      runs = must(["log", "--format=%ct"], dir).split("\n").filter((t) => t && Number(t) >= dayStart).length;
    } else must(["init", "-q", "-b", config.branch, dir]);
    const { changed, pruned } = writeDays(dir, days, config, now);
    if (!changed.length) return { result: "unchanged", changed, pruned, runs, attempts: attempt };
    if (runs >= config.maxRunsPerDay) throw new Error(`run cap: ${runs} commits on ${config.branch} today, at most ${config.maxRunsPerDay}; nothing written`);
    must(["add", "-A", "signals"], dir);
    must([...BOT, "commit", "-q", "-m", `signals: ${changed.length} file(s), ${pruned.length} old day(s) removed`], dir);
    beforePush(attempt);
    const push = git(["push", "-q", remote, `HEAD:${ref}`], dir);
    if (push.status === 0) return { result: "pushed", changed, pruned, runs: runs + 1, attempts: attempt };
    last = `${there.status === 2 ? `cannot start the branch ${config.branch} (a ruleset may keep new branches for people, docs/signals.md): ` : ""}${push.err}`;
  }
  throw new Error(`git push failed twice: ${last}`);
}

export function run({ argv = process.argv.slice(2), env = process.env, now = Date.now(), log = console.log, error = console.error, root = ROOT } = {}) {
  let v;
  let cmd;
  try {
    const p = parseArgs({ args: argv, allowPositionals: true, options: { remote: { type: "string" }, work: { type: "string" } } });
    [v, cmd] = [p.values, p.positionals.length === 1 ? p.positionals[0] : null];
  } catch {
    cmd = null;
  }
  if (!["check", "store"].includes(cmd) || (cmd === "store" && !(v.remote && v.work))) {
    error(USAGE);
    return 2;
  }
  try {
    const config = loadSignalsConfig(readFileSync(join(root, "config/signals.json"), "utf8"));
    const { days } = decodePayload(env.SF_PAYLOAD ?? "", config, now);
    for (const d of days) {
      const n = (o) => Object.keys(o).length;
      log(`ok ${d.day} ${d.machine}: ${d.summary.sessions} sessions, ${n(d.skills)} skills, ${n(d.commands)} commands, ${n(d.modules)} modules`);
    }
    if (cmd === "store") {
      const r = store({ remote: v.remote, work: resolve(v.work), days, config, now });
      log(`${config.branch}: ${r.result}, ${r.changed.length} file(s) changed, ${r.pruned.length} old day(s) removed, run ${r.runs} of ${config.maxRunsPerDay} today`);
    }
    return 0;
  } catch (err) {
    error(`REFUSED ${err.message}`);
    return 1;
  }
}

const invoked = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (invoked) process.exitCode = run();
