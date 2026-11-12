// Layer 6 and release. The bot adds skills to a department repo, re-checks the whole repo with the trusted validator and
// pushes one commit plus the next Ver* tag; each Mac's Harness then gates and installs it. With dryRun nothing is pushed.
import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { SLUG_RE } from "./skillfile.mjs";

export const expandHome = (p) => (p === "~" ? homedir() : p.startsWith("~/") ? join(homedir(), p.slice(2)) : p);

/** Next release tag after the highest VerX.Y.Z (patch + 1); Ver1.0.0 when there is none. */
export function nextTag(tags) {
  const versions = tags
    .map((t) => t.trim().match(/^Ver(\d+)\.(\d+)\.(\d+)$/))
    .filter(Boolean)
    .map((m) => m.slice(1, 4).map(Number))
    .sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  const top = versions.at(-1);
  return top ? `Ver${top[0]}.${top[1]}.${top[2] + 1}` : "Ver1.0.0";
}

/** assignments.conf with a "<group> <agent>" line, added only when no line already gives that group (or "*") to the agent. */
export function ensureAssignment(text, group, agent) {
  const has = text.split(/\r?\n/).some((line) => {
    const [who, to] = line.replace(/#.*/, "").trim().split(/\s+/);
    return (who === group || who === "*") && to === agent;
  });
  if (has) return text;
  const base = text.trim() ? text.replace(/\n*$/, "\n") : "";
  return `${base}${group} ${agent}\n`;
}

/** Skills already published today, from the state log (one JSON line per published skill). */
export function publishedOn(stateFile, date) {
  if (!existsSync(stateFile)) return 0;
  return readFileSync(stateFile, "utf8").split("\n").filter(Boolean).filter((l) => {
    try {
      return JSON.parse(l).date === date;
    } catch {
      return true; // an unreadable line counts against the limit rather than lifting it
    }
  }).length;
}

/** Skill names in a skills repo checkout: skills/<slug>/SKILL.md and skills/<group>/<slug>/SKILL.md. */
export function slugsIn(repoDir) {
  const root = join(repoDir, "skills");
  const found = new Set();
  if (!existsSync(root)) return found;
  for (const top of readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory())) {
    if (existsSync(join(root, top.name, "SKILL.md"))) found.add(top.name);
    else for (const child of readdirSync(join(root, top.name), { withFileTypes: true })) if (child.isDirectory()) found.add(child.name);
  }
  return found;
}

/**
 * Git with the bot token: the kit's askpass helper reads it from a 600 file, so it is never on a command line, in a URL
 * or in the macOS keychain.
 */
export function gitRunner({ tokenFile, askpass }) {
  const env = {
    ...process.env, GIT_ASKPASS: expandHome(askpass), GIT_TERMINAL_PROMPT: "0", HARNESS_GIT_USER: "x-access-token",
    TOKEN_FILE: expandHome(tokenFile), GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "credential.helper", GIT_CONFIG_VALUE_0: "",
  };
  return (args, cwd) => new Promise((resolvePromise, reject) => {
    execFile("git", args, { cwd, env, timeout: 5 * 60 * 1000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`git ${args[0]} failed: ${String(stderr || err.message).slice(-300)}`));
      else resolvePromise(stdout);
    });
  });
}

const run = (cmd, args) => new Promise((resolvePromise, reject) => {
  execFile(cmd, args, { maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => (err ? reject(new Error(`${stdout}${stderr}`.slice(-600))) : resolvePromise(stdout)));
});

/** Shallow clones of every target repo, to refuse a name another repo already uses (skills-sync rejects duplicates). */
export async function namesByRepo(git, owner, repos) {
  const base = mkdtempSync(join(tmpdir(), "skill-factory-names-"));
  const byRepo = new Map();
  for (const repo of repos) {
    const dir = join(base, repo);
    await git(["clone", "--quiet", "--depth", "1", `https://github.com/${owner}/${repo}.git`, dir]);
    byRepo.set(repo, slugsIn(dir));
  }
  return byRepo;
}

/**
 * @param {ReturnType<typeof gitRunner>} git
 * @param {{ owner: string, repo: string, branch: string, group: string, agent: string, skills: { slug: string, dir: string }[],
 *   validator: string, node: string, user: string, email: string, dryRun: boolean }} p
 */
export async function publishRepo(git, p) {
  const dir = mkdtempSync(join(tmpdir(), `skill-factory-${p.repo}-`));
  await git(["clone", "--quiet", "--branch", p.branch, `https://github.com/${p.owner}/${p.repo}.git`, dir]);
  const existing = slugsIn(dir);
  const added = [];
  const skipped = [];
  for (const s of p.skills) {
    if (!SLUG_RE.test(s.slug)) throw new Error(`bad slug: ${s.slug}`);
    if (existing.has(s.slug)) {
      skipped.push({ slug: s.slug, reason: "already in this repo" });
      continue;
    }
    const dest = join(dir, "skills", p.group, s.slug);
    mkdirSync(join(dir, "skills", p.group), { recursive: true });
    cpSync(s.dir, dest, { recursive: true });
    added.push(s.slug);
  }
  if (!added.length) return { repo: p.repo, added, skipped, tag: null, pushed: false };
  const assignments = join(dir, "assignments.conf");
  writeFileSync(assignments, ensureAssignment(existsSync(assignments) ? readFileSync(assignments, "utf8") : "", p.group, p.agent));
  await run(expandHome(p.node), [expandHome(p.validator), dir]);
  await git(["add", "-A"], dir);
  const stat = (await git(["diff", "--cached", "--stat"], dir)).trim();
  const tag = nextTag((await git(["tag", "-l", "Ver*"], dir)).split("\n"));
  if (p.dryRun) return { repo: p.repo, added, skipped, tag, stat, pushed: false };
  await git(["-c", `user.name=${p.user}`, "-c", `user.email=${p.email}`, "commit", "--quiet", "-m", `feat(skills): add ${added.join(", ")} (skill-factory)`], dir);
  await git(["push", "--quiet", "origin", `HEAD:${p.branch}`], dir);
  await git(["tag", tag], dir);
  await git(["push", "--quiet", "origin", tag], dir);
  return { repo: p.repo, added, skipped, tag, stat, pushed: true };
}
