// Layer 6 and release. The bot adds skills to skills/<group>-auto/ of its target repo (a department repo, or skill-factory), re-checks the whole repo with the
// trusted validator and pushes one commit plus the repo's next release tag (skills/vX.Y.Z; auto/vX.Y.Z in skill-factory); each Mac's Harness then gates and
// installs it. With dryRun nothing is pushed.
import { execFile } from "node:child_process";
import { appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SLUG_RE } from "./skillfile.mjs";
import { ISSUE_RE } from "./state.mjs";

export const expandHome = (p) => (p === "~" ? homedir() : p.startsWith("~/") ? join(homedir(), p.slice(2)) : p);

/** Next release tag after the highest <prefix>X.Y.Z (patch + 1); <prefix>1.0.0 when there is none. */
export function nextTag(tags, prefix = "Ver") {
  const re = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\d+)\\.(\\d+)\\.(\\d+)$`);
  const versions = tags
    .map((t) => t.trim().match(re))
    .filter(Boolean)
    .map((m) => m.slice(1, 4).map(Number))
    .sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  const top = versions.at(-1);
  return top ? `${prefix}${top[0]}.${top[1]}.${top[2] + 1}` : `${prefix}1.0.0`;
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

// Top-level folders that are never a platform folder (same list as the validator's).
const RESERVED_TOP = new Set(["skills", "agents", "tools"]);
const subdirs = (dir) => readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

/**
 * Skill names in a skills repo checkout, in the validator's layouts: skills/<slug>/SKILL.md, skills/<group>/<slug>/SKILL.md
 * and <platform>/skills/<slug>/ (a top-level folder holding skills/, as in dept-mkt-ecom/shopee/skills/).
 */
export function slugsIn(repoDir) {
  const found = new Set();
  const root = join(repoDir, "skills");
  if (existsSync(root)) {
    for (const top of subdirs(root)) {
      if (existsSync(join(root, top, "SKILL.md"))) found.add(top);
      else for (const child of subdirs(join(root, top))) found.add(child);
    }
  }
  if (!existsSync(repoDir)) return found;
  for (const top of subdirs(repoDir).filter((n) => !n.startsWith(".") && !RESERVED_TOP.has(n))) {
    const platformSkills = join(repoDir, top, "skills");
    if (existsSync(platformSkills) && lstatSync(platformSkills).isDirectory()) for (const child of subdirs(platformSkills)) found.add(child);
  }
  return found;
}

/**
 * Git with the bot token: the kit's askpass helper reads it from a 600 file, so it is never on a command line, in a URL
 * or in the macOS keychain.
 */
export const gitEnv = ({ tokenFile, askpass }) => ({
  ...process.env, GIT_ASKPASS: expandHome(askpass), GIT_TERMINAL_PROMPT: "0", HARNESS_GIT_USER: "x-access-token",
  TOKEN_FILE: expandHome(tokenFile), GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "credential.helper", GIT_CONFIG_VALUE_0: "",
});

export function gitRunner({ tokenFile, askpass }) {
  const env = gitEnv({ tokenFile, askpass });
  return (args, cwd) => new Promise((resolvePromise, reject) => {
    execFile("git", args, { cwd, env, timeout: 5 * 60 * 1000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`git ${args[0]} failed: ${String(stderr || err.message).slice(-300)}`));
      else resolvePromise(stdout);
    });
  });
}

/** Runs a program (the validator); rejects with the tail of its output. */
export const run = (cmd, args) => new Promise((resolvePromise, reject) => {
  execFile(cmd, args, { maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => (err ? reject(new Error(`${stdout}${stderr}`.slice(-600))) : resolvePromise(stdout)));
});

/**
 * Where a target's skills go: its repo, its group (with `groups`, "<group of the target>-<autoGroup>", so one shared repo
 * keeps each department's skills apart; without, autoGroup), the assignment id (installAgents entry, else installAgent)
 * and the release tag prefix the Macs read from that repo (tagPrefixByRepo entry, else tagPrefix).
 */
export function releaseUnit(config, target) {
  const prefix = config.groups?.[target];
  const repo = config.targets[target];
  return { repo, group: prefix ? `${prefix}-${config.autoGroup}` : config.autoGroup,
    agent: config.installAgents?.[target] ?? config.installAgent, tagPrefix: config.tagPrefixByRepo?.[repo] ?? config.tagPrefix };
}

/** Shallow clones of every target repo, to refuse a name another repo already uses (skills-sync rejects duplicates). */
export async function namesByRepo(git, owner, repos) {
  const base = mkdtempSync(join(tmpdir(), "skill-factory-names-"));
  const byRepo = new Map();
  for (const repo of new Set(repos)) {  // several targets may share one repo
    const dir = join(base, repo);
    await git(["clone", "--quiet", "--depth", "1", `https://github.com/${owner}/${repo}.git`, dir]);
    byRepo.set(repo, slugsIn(dir));
  }
  return byRepo;
}

/**
 * @param {ReturnType<typeof gitRunner>} git
 * @param {{ owner: string, repo: string, branch: string, group: string, agent: string, skills: { slug: string, dir: string, fixes?: string }[],
 *   validator: string, node: string, user: string, email: string, dryRun: boolean }} p `fixes`: the factory issue ("owner/repo#n",
 *   lib/issues.mjs) a skill answers; the commit names it in a "Fixes" line so the request links to the release.
 */
export async function publishRepo(git, p) {
  // A checkout of a private department repo: never left behind in the temp folder.
  const dir = mkdtempSync(join(tmpdir(), `skill-factory-${p.repo}-`));
  try {
    return await publishIn(dir, git, p);
  } finally {
    // A cleanup failure must not turn a pushed release into an error (it would be retried and refused as a duplicate).
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch (err) {
      console.error(`note: temp checkout ${dir} not removed (${err.code ?? "error"})`);
    }
  }
}

const oneLine = (err) => String(err?.message ?? err).replace(/\s+/g, " ").slice(0, 200);

async function publishIn(dir, git, p) {
  await git(["clone", "--quiet", "--branch", p.branch, `https://github.com/${p.owner}/${p.repo}.git`, dir]);
  const existing = slugsIn(dir);
  const added = [];
  const skipped = [];
  const fixes = new Set();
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
    if (typeof s.fixes === "string" && ISSUE_RE.test(s.fixes)) fixes.add(s.fixes);
  }
  if (!added.length) return { repo: p.repo, added, skipped, tag: null, pushed: false };
  const assignments = join(dir, "assignments.conf");
  writeFileSync(assignments, ensureAssignment(existsSync(assignments) ? readFileSync(assignments, "utf8") : "", p.group, p.agent));
  await run(expandHome(p.node), [expandHome(p.validator), dir]);
  await git(["add", "-A"], dir);
  const stat = (await git(["diff", "--cached", "--stat"], dir)).trim();
  const prefix = p.tagPrefix ?? "Ver";
  const tag = nextTag((await git(["tag", "-l", `${prefix}*`], dir)).split("\n"), prefix);
  if (p.dryRun) return { repo: p.repo, added, skipped, tag, stat, pushed: false };
  await git(["-c", `user.name=${p.user}`, "-c", `user.email=${p.email}`, "commit", "--quiet", "-m", `feat(skills): add ${added.join(", ")} (skill-factory)`,
    ...(fixes.size ? ["-m", [...fixes].map((f) => `Fixes ${f}`).join("\n")] : [])], dir);
  // The commit is out once pushRelease returns, so the skills are released whatever happens to the tag: a tag is a pointer,
  // and the next release tag of this repo points past this commit too, so the Macs install them then. Reporting an error
  // here would retry skills that are already in the repo and never count them as released.
  const tagError = await pushRelease(git, dir, p.branch, tag);
  if (tagError) return { repo: p.repo, added, skipped, tag: null, stat, pushed: true, tagError };
  return { repo: p.repo, added, skipped, tag, stat, pushed: true };
}

/**
 * Pushes the checkout's commit to `branch`, then `tag` on it. Throws only when the commit is not on the remote; a tag that
 * fails comes back as a one-line error (null when the tag is out).
 */
export async function pushRelease(git, dir, branch, tag) {
  try {
    await git(["push", "--quiet", "origin", `HEAD:${branch}`], dir);
  } catch (err) {
    // A push can fail on this side after the remote took it (timeout, dropped connection): the remote branch tip decides.
    const head = (await git(["rev-parse", "HEAD"], dir)).trim();
    const remote = await git(["ls-remote", "origin", `refs/heads/${branch}`], dir).catch(() => "");
    if (!head || remote.split(/\s/)[0] !== head) throw err;
  }
  try {
    await git(["tag", tag], dir);
    await git(["push", "--quiet", "origin", tag], dir);
  } catch (err) {
    return oneLine(err);
  }
  return null;
}

/**
 * One commit for a repo's skills; if that fails, one commit per skill, so a skill the validator refuses (or one that
 * breaks the commit) takes only itself down. publishRepo throws only when its commit is not on the remote, so trying
 * again is safe.
 * @template S
 * @param {(skills: S[]) => Promise<object>} publishOne
 * @param {S[]} skills
 * @returns {Promise<{ done: { skills: S[], result: object }[], failed: { skill: S, error: unknown }[], groupError: unknown }>}
 */
export async function publishGroup(publishOne, skills) {
  try {
    return { done: [{ skills, result: await publishOne(skills) }], failed: [], groupError: null };
  } catch (err) {
    if (skills.length < 2) return { done: [], failed: skills.map((skill) => ({ skill, error: err })), groupError: null };
    const done = [];
    const failed = [];
    for (const skill of skills) {
      try {
        done.push({ skills: [skill], result: await publishOne([skill]) });
      } catch (error) {
        failed.push({ skill, error });
      }
    }
    return { done, failed, groupError: err };
  }
}

/**
 * Release of the skills that passed every layer: one publishGroup per repo. Sets each skill's status (released,
 * ready-dry-run, skipped-already-in-repo, error-publish), tag and notes, and appends every pushed skill to the
 * daily-limit file (`tag: null` when its tag failed: it still counts). Returns the releases.
 * @param {{ slug: string, status: string, notes: string[], tag?: string }[]} skills
 * @param {{ repoOf: (skill: object) => string, publishOne: (repo: string, skills: object[]) => Promise<object>,
 *   publish: boolean, stateFile: string, date: string }} o
 */
export async function releaseSkills(skills, { repoOf, publishOne, publish, stateFile, date }) {
  const releases = [];
  for (const repo of new Set(skills.map(repoOf))) {
    const group = skills.filter((c) => repoOf(c) === repo);
    const { done, failed, groupError } = await publishGroup((cs) => publishOne(repo, cs), group);
    if (groupError) for (const c of group) c.notes.push(`published one by one after: ${oneLine(groupError)}`);
    for (const { skill: c, error } of failed) [c.status, c.notes] = ["error-publish", [...c.notes, `publish ${repo}: ${oneLine(error)}`]];
    for (const { skills: cs, result } of done) {
      releases.push(result);
      for (const c of cs) {
        c.status = result.added.includes(c.slug) ? (publish ? "released" : "ready-dry-run") : "skipped-already-in-repo";
        if (c.status !== "released") continue;
        if (result.tag) c.tag = result.tag;
        else c.notes.push(`tag push failed (${result.tagError}); the next release tag of ${repo} carries it`);
      }
      if (publish && result.pushed) {
        mkdirSync(dirname(stateFile), { recursive: true });
        for (const slug of result.added) appendFileSync(stateFile, `${JSON.stringify({ date, slug, repo: result.repo, tag: result.tag })}\n`);
      }
    }
  }
  return releases;
}
