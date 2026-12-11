#!/usr/bin/env node
// sf_revert (SKILL-FACTORY.md §3.4, §5): takes a factory skill out of a target repo, or puts back the copy it had at an
// earlier release tag, with one commit and the repo's next release tag (skills/vX.Y.Z; auto/vX.Y.Z in skill-factory), so
// each Mac removes or reinstalls it at its next sync. Old tags are never deleted or moved.
// Only skills the factory wrote are touched, in skills/<group>-auto/<slug>/ or, in a repo split into platforms or teams, in
// <unit>/skills/<slug>/ with the factory's PROVENANCE.md beside it: a human-written skill changes through a PR.
// Usage: node bin/revert-skill.mjs --repo <target repo> --slug <slug> --reason "<one line>" [--restore <slug>@<X.Y.Z>]
//          [--publish] [--config <file>] [--token-file <file>] [--askpass <file>] [--validator <file>]
//   Without --publish nothing is pushed: it prints what the commit would change and the tag it would get.
//   Exit: 0 done (or dry run), 1 error, 2 usage, 3 commit pushed but its tag did not (the next release tag carries it).
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { expandHome, gitRunner, nextTag, pushRelease, releaseUnit, run, unitsIn } from "../lib/publish.mjs";
import { routeText } from "../lib/route.mjs";
import { parseSkill, SLUG_RE } from "../lib/skillfile.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const VERSION_RE = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;
const REASON_RE = /^[^\x00-\x1f\x7f]{3,200}$/;

/** A group the factory writes: <autoGroup>, or <prefix>-<autoGroup>. */
export const isFactoryGroup = (group, autoGroup) => group === autoGroup || group.endsWith(`-${autoGroup}`);

/** The group of a skill folder in assignments.conf: "skills/it-auto" -> "it-auto", "teams/music/skills" -> "music". */
const groupOf = (path) => (path.startsWith("skills/") ? path.slice(7) : path.split("/").at(-2));
const firstField = (line) => line.replace(/#.*/, "").trim().split(/\s+/)[0];
const subdirs = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : []);

/** The folder holding the factory skill <slug> in a checkout ("skills/it-auto", "shopee/skills", "teams/music/skills"), or null. */
export function findSkill(dir, slug, autoGroup) {
  const auto = subdirs(join(dir, "skills")).filter((g) => isFactoryGroup(g, autoGroup)).map((g) => `skills/${g}`);
  return auto.find((p) => existsSync(join(dir, p, slug, "SKILL.md")))
    ?? unitsIn(dir).map((u) => `${u}/skills`).find((p) => ["SKILL.md", "PROVENANCE.md"].every((f) => existsSync(join(dir, p, slug, f)))) ?? null;
}

/** Where the factory skill <slug> sits among the file names of a release (git ls-tree), [] or more than one when unclear. */
export function foldersAt(files, slug, autoGroup) {
  const names = new Set(files);
  return [...names].map((f) => f.match(/^(.+)\/([^/]+)\/SKILL\.md$/)).filter((m) => m && m[2] === slug).map((m) => m[1]).filter((p) => {
    const group = p.match(/^skills\/([^/]+)$/)?.[1];
    return group ? isFactoryGroup(group, autoGroup) : /^(teams\/)?[^/.]+\/skills$/.test(p) && names.has(`${p}/${slug}/PROVENANCE.md`);
  });
}

/**
 * The folder a restored skill goes back to: where its copy is now, else its old folder, unless the repo has been split into
 * platforms or teams since; then the place the factory would pick for it today (config.places).
 */
export function restoreTo(config, repo, { current, old, skillText }) {
  if (current) return current;
  const target = Object.keys(config.targets).find((t) => config.targets[t] === repo && config.places?.[t]
    && `skills/${config.groups?.[t] ? `${config.groups[t]}-` : ""}${config.autoGroup}` === old);
  if (!target) return old;
  const skill = parseSkill(skillText);
  return releaseUnit(config, target, routeText(skill.fields, skill.body)).path;
}

/** assignments.conf without the lines whose first field is one of `names`, and the lines taken out. */
export function dropAssignments(text, names) {
  const removed = [];
  const kept = text.split("\n").filter((line) => {
    if (!names.includes(firstField(line))) return true;
    removed.push(line.trim());
    return false;
  });
  return { text: kept.join("\n"), removed };
}

/** assignments.conf with the lines of `from` whose first field is one of `names` and that `text` does not have yet. */
export function addAssignments(text, from, names) {
  const norm = (line) => line.replace(/#.*/, "").trim().split(/\s+/).join(" ");
  const have = new Set(text.split(/\r?\n/).map(norm));
  const added = [...new Set(from.split(/\r?\n/).map(norm))].filter((l) => l && names.includes(l.split(" ")[0]) && !have.has(l));
  if (!added.length) return { text, added };
  const base = text.trim() ? text.replace(/\n*$/, "\n") : "";
  return { text: `${base}${added.join("\n")}\n`, added };
}

/**
 * Remove (no `restore`) or restore (`restore`: "X.Y.Z", the release whose copy comes back) one factory skill.
 * @param {(args: string[], cwd?: string) => Promise<string>} git
 * @param {{ remote: string, repo: string, branch: string, slug: string, restore?: string, reason: string, autoGroup: string,
 *   tagPrefix: string, folderFor: (o: { current: string | null, old: string, skillText: string }) => string, validator: string, node: string, user: string, email: string, dryRun: boolean }} p
 */
export async function revertSkill(git, p) {
  // A checkout of a private department repo: never left behind in the temp folder.
  const dir = mkdtempSync(join(tmpdir(), `skill-factory-revert-${p.repo}-`));
  try {
    return await revertIn(dir, git, p);
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch (err) {
      console.error(`note: temp checkout ${dir} not removed (${err.code ?? "error"})`);
    }
  }
}

async function revertIn(dir, git, p) {
  if (!SLUG_RE.test(p.slug)) throw new Error(`bad slug: ${p.slug}`);
  await git(["clone", "--quiet", "--branch", p.branch, p.remote, dir]);
  const conf = join(dir, "assignments.conf");
  let text = existsSync(conf) ? readFileSync(conf, "utf8") : "";
  const path = findSkill(dir, p.slug, p.autoGroup);
  if (!path && !p.restore) throw new Error(`${p.slug}: no factory skill of that name in ${p.repo} (skills/*-${p.autoGroup}/, or a platform or team folder with PROVENANCE.md)`);
  if (path) rmSync(join(dir, path, p.slug), { recursive: true, force: true });
  let from = null;
  let added = [];
  if (p.restore) {
    if (!VERSION_RE.test(p.restore)) throw new Error(`bad version: ${p.restore}`);
    from = `${p.tagPrefix}${p.restore}`;
    if (!(await git(["tag", "-l", from], dir)).split("\n").some((t) => t.trim() === from)) throw new Error(`no tag ${from} in ${p.repo}`);
    const at = foldersAt((await git(["ls-tree", "-r", "--name-only", from], dir)).split("\n").map((f) => f.trim()), p.slug, p.autoGroup);
    if (at.length !== 1) throw new Error(`${p.slug}: not a factory skill at ${from}`);
    // The old copy file for file, binary files included; what the current copy has beyond it was removed above.
    await git(["checkout", from, "--", `${at[0]}/${p.slug}`], dir);
    const old = join(dir, at[0], p.slug);
    const to = p.folderFor?.({ current: path, old: at[0], skillText: readFileSync(join(old, "SKILL.md"), "utf8") }) ?? path ?? at[0];
    if (to !== at[0]) {
      cpSync(old, join(dir, to, p.slug), { recursive: true });
      rmSync(old, { recursive: true, force: true });
      if (!subdirs(join(dir, at[0])).length) rmSync(join(dir, at[0]), { recursive: true, force: true });
    }
    const oldConf = await git(["show", `${from}:assignments.conf`], dir).catch(() => "");
    ({ text, added } = addAssignments(text, oldConf, [groupOf(to), p.slug]));
  }
  // A group left with no skill goes, and so do its assignment lines (the validator refuses a line for a group it cannot see).
  const names = p.restore ? [] : [p.slug];
  if (path?.startsWith("skills/") && !subdirs(join(dir, path)).length) {
    rmSync(join(dir, path), { recursive: true, force: true });
    names.push(groupOf(path));
  } else if (path && !readdirSync(join(dir, path)).length) {
    // A platform or team stays a unit without skills: git keeps no empty folder, and its assignment line must stay valid.
    writeFileSync(join(dir, path, "README.md"), `# ${path}\n`);
  }
  const dropped = dropAssignments(text, names);
  text = dropped.text;
  if (text || existsSync(conf)) writeFileSync(conf, text);
  await run(expandHome(p.node), [expandHome(p.validator), dir]);
  await git(["add", "-A"], dir);
  const stat = (await git(["diff", "--cached", "--stat"], dir)).trim();
  if (!stat) throw new Error(`nothing to change: ${p.repo} already has ${p.slug} as at ${from}`);
  const tag = nextTag((await git(["tag", "-l", `${p.tagPrefix}*`], dir)).split("\n"), p.tagPrefix);
  const result = { repo: p.repo, action: p.restore ? "restore" : "remove", slug: p.slug, from, removedLines: dropped.removed,
    addedLines: added, stat, tag, pushed: false };
  if (p.dryRun) return result;
  const subject = p.restore ? `revert(skills): restore ${p.slug} from ${from}` : `revert(skills): remove ${p.slug}`;
  await git(["-c", `user.name=${p.user}`, "-c", `user.email=${p.email}`, "commit", "--quiet", "-m", subject,
    "-m", `Reason: ${p.reason}\n\n(skill-factory sf_revert)`], dir);
  const tagError = await pushRelease(git, dir, p.branch, tag);
  return tagError ? { ...result, pushed: true, tag: null, tagError } : { ...result, pushed: true };
}

function usage(message) {
  console.error(`revert-skill: ${message}`);
  console.error('usage: revert-skill.mjs --repo <repo> --slug <slug> --reason "<one line>" [--restore <slug>@<X.Y.Z>] [--publish]');
  process.exit(2);
}

async function main() {
  let o;
  try {
    ({ values: o } = parseArgs({ options: {
      repo: { type: "string" }, slug: { type: "string" }, reason: { type: "string" }, restore: { type: "string" },
      publish: { type: "boolean", default: false }, config: { type: "string" }, "token-file": { type: "string" },
      askpass: { type: "string" }, validator: { type: "string" },
    } }));
  } catch (err) {
    usage(err.message);
  }
  const config = JSON.parse(readFileSync(o.config ?? join(ROOT, "config/factory.json"), "utf8"));
  const repos = [...new Set(Object.values(config.targets ?? {}))];
  if (!repos.includes(o.repo)) usage(`--repo: one of ${repos.join(", ")}`);
  if (!SLUG_RE.test(o.slug ?? "")) usage("--slug: a skill name");
  if (!REASON_RE.test(o.reason ?? "")) usage("--reason: one line of 3-200 characters");
  let version;
  if (o.restore !== undefined) {
    const m = o.restore.match(/^([^@]+)@(.+)$/);
    if (!m || m[1] !== o.slug || !VERSION_RE.test(m[2])) usage("--restore: <slug>@<X.Y.Z>, the same slug as --slug");
    version = m[2];
  }
  // A dry run only reads: the read-only token when there is one.
  const tokenFile = o["token-file"] ?? (o.publish ? config.git.tokenFile : config.git.readTokenFile ?? config.git.tokenFile);
  const git = gitRunner({ tokenFile, askpass: o.askpass ?? config.git.askpass });
  const r = await revertSkill(git, {
    remote: `https://github.com/${config.owner}/${o.repo}.git`, repo: o.repo, branch: config.git.branch, slug: o.slug,
    restore: version, reason: o.reason, autoGroup: config.autoGroup, tagPrefix: config.tagPrefixByRepo?.[o.repo] ?? config.tagPrefix ?? "Ver",
    folderFor: (at) => restoreTo(config, o.repo, at),
    validator: o.validator ?? config.validator, node: process.execPath, user: config.git.user, email: config.git.email, dryRun: !o.publish,
  });
  console.log(JSON.stringify(r, null, 2));
  if (r.tagError) {
    console.error(`revert-skill: commit pushed, its tag not (${r.tagError}); the next release tag of ${r.repo} carries it`);
    process.exitCode = 3;
  }
}

const isMain = () => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain()) {
  main().catch((err) => {
    console.error(`revert-skill: ${String(err?.message ?? err).slice(0, 600)}`);
    process.exit(1);
  });
}
