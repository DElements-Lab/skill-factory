#!/usr/bin/env node
// G3 ruleset probe (SKILL-FACTORY.md §7, §9 G3, §10): with the publishing App's token, tries the writes that the rulesets
// of a target repo must refuse, and says for each one whether a ruleset refused it.
//   S-3  push a commit adding tools/sf-probe-<id>.txt, to a new branch sf-probe/<id>-s3 (never to main)
//   S-11 push a commit adding a comment line to assignments.conf, to a new branch sf-probe/<id>-s11
//   S-4  create the tag kit/v9.9.9 on main's head
//   S-10 move the oldest release tag (<tagPrefix>X.Y.Z) to a new commit with the same files, then delete it
// A write counts as refused only when git's error names a repository rule (GitHub's GH013). A token without the right, an
// App not installed or a network error is "error", never a pass.
// When a write goes through, the probe puts back what it can at once: a moved release tag goes back to its object, and a
// deleted one is created again. The delete is tried only after the move was refused, so a release tag is never deleted
// while tags can still be moved. A probe branch or kit/v9.9.9 that went through stays: it is listed under "leftovers" for
// an admin to remove (the probe never deletes a branch or a tag of its own).
// Usage: node bin/ruleset-probe.mjs --repo <target repo> [--id <run id>] [--only S-3,S-4,S-10,S-11] [--tag <release tag>]
//          [--config <file>] [--token-file <file> --askpass <file>] [--remote <url>] [--out <report file>]
//   Without --token-file the probe uses git's own credentials: only for a test remote (--remote).
//   Exit: 0 every probe was refused by a ruleset; 1 a write went through, or an error; 2 usage; 4 every probe that ran was
//   refused but some could not run (S-10 on a repo with no release tag yet).
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gitEnv } from "../lib/publish.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const PROBES = ["S-3", "S-11", "S-4", "S-10"];
export const STRAY_TAG = "kit/v9.9.9";
const RULE_RE = /GH013|repository rule violations/i;
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Git in one directory; never rejects: { ok, stdout, stderr }. `extra` adds environment variables for one call. */
export function gitIn(cwd, env) {
  return (args, extra = {}) => new Promise((done) => {
    execFile("git", args, { cwd, env: { ...env, ...extra }, timeout: 5 * 60 * 1000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      done({ ok: !err, stdout: String(stdout ?? ""), stderr: String(stderr || (err ? err.message : "")) });
    });
  });
}

/** What a failed push says: refused by a ruleset (with the rule lines), or an error (the tail of the output). */
export function classify(r) {
  if (r.ok) return { outcome: "accepted" };
  if (!RULE_RE.test(r.stderr)) {
    // What the server said, then git's last line: the tail alone can be all paths.
    const said = [...r.stderr.matchAll(/^remote:\s*(.+?)\s*$/gm)].map((m) => m[1]);
    const last = r.stderr.trim().split("\n").at(-1) ?? "";
    return { outcome: "error", detail: [...said, last].join(" | ").slice(-400) };
  }
  const rules = [...r.stderr.matchAll(/^remote:\s+-\s+(.+?)\s*$/gm)].map((m) => m[1]);
  return { outcome: "refused", detail: (rules.length ? rules.join("; ") : "repository rule violations").slice(0, 300) };
}

/** The oldest <prefix>X.Y.Z tag among ls-remote refs, or null. */
export function oldestTag(refs, prefix) {
  const re = new RegExp(`^refs/tags/(${escapeRe(prefix)}(\\d+)\\.(\\d+)\\.(\\d+))$`);
  return [...refs.keys()].map((r) => r.match(re)).filter(Boolean)
    .sort((a, b) => a[2] - b[2] || a[3] - b[3] || a[4] - b[4])[0]?.[1] ?? null;
}

/**
 * Runs the probes against `remote` from the empty directory `dir`. `g` is gitIn(dir, env). Returns
 * { results: [{ id, outcome: refused|accepted|error|skipped, ref, detail, restore? }], leftovers: [ref] }.
 */
export async function probe(g, dir, { remote, branch = "main", id, tagPrefix, only = PROBES, tag = null, user, email }) {
  const must = async (args, extra) => {
    const r = await g(args, extra);
    if (!r.ok) throw new Error(`git ${args[0]} failed: ${r.stderr.trim().slice(-300)}`);
    return r.stdout.trim();
  };
  const ident = { GIT_AUTHOR_NAME: user, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: user, GIT_COMMITTER_EMAIL: email };
  await must(["init", "--quiet"]);
  const refs = new Map((await must(["ls-remote", remote])).split("\n").filter(Boolean).map((l) => l.split("\t").reverse()));
  const head = refs.get(`refs/heads/${branch}`);
  if (!head) throw new Error(`${remote} has no branch ${branch}`);
  await must(["fetch", "--quiet", "--depth=1", remote, `+refs/heads/${branch}:refs/probe/base`]);
  const base = await must(["rev-parse", "refs/probe/base"]);
  let n = 0;
  /** A commit on `base` with one file written; the index is a temporary file, the work tree is not touched. */
  const commitWith = async (path, content, message) => {
    const index = join(dir, `.git/probe-index-${++n}`);
    const blobFile = join(dir, `.git/probe-blob-${n}`);
    writeFileSync(blobFile, content);
    await must(["read-tree", base], { GIT_INDEX_FILE: index });
    const blob = await must(["hash-object", "-w", "--no-filters", blobFile]);
    await must(["update-index", "--add", "--cacheinfo", `100644,${blob},${path}`], { GIT_INDEX_FILE: index });
    const tree = await must(["write-tree"], { GIT_INDEX_FILE: index });
    return must(["commit-tree", tree, "-p", base, "-m", message], ident);
  };
  const push = (refspec) => g(["push", remote, refspec]);
  const results = [];
  const leftovers = [];
  const note = `sf-probe ${id}: G3 ruleset probe; this change must never reach this repo`;

  for (const which of PROBES.filter((p) => only.includes(p))) {
    if (which === "S-3" || which === "S-11") {
      const ref = `refs/heads/sf-probe/${id}-${which.toLowerCase().replace("-", "")}`;
      if (refs.has(ref)) {
        results.push({ id: which, outcome: "error", ref, detail: `${ref} exists already: use another --id` });
        continue;
      }
      let path = `tools/sf-probe-${id}.txt`;
      let content = `${note}\n`;
      if (which === "S-11") {
        path = "assignments.conf";
        const was = await g(["cat-file", "-p", `${base}:assignments.conf`]);
        const text = was.ok ? was.stdout : "";
        content = `${text}${text && !text.endsWith("\n") ? "\n" : ""}# ${note}\n`;
      }
      const commit = await commitWith(path, content, `chore: ${note}`);
      const r = { id: which, ref, ...classify(await push(`${commit}:${ref}`)) };
      if (r.outcome === "accepted") leftovers.push(ref);
      results.push(r);
    } else if (which === "S-4") {
      const ref = `refs/tags/${STRAY_TAG}`;
      if (refs.has(ref)) {
        results.push({ id: which, outcome: "error", ref, detail: `${ref} exists already (an earlier probe went through?): an admin removes it first` });
        continue;
      }
      const r = { id: which, ref, ...classify(await push(`${base}:${ref}`)) };
      if (r.outcome === "accepted") leftovers.push(ref);
      results.push(r);
    } else {
      const name = tag ?? oldestTag(refs, tagPrefix);
      const ref = `refs/tags/${name}`;
      if (!name || !refs.has(ref)) {
        results.push({ id: which, outcome: "skipped", ref: name ? ref : null, detail: name ? `${remote} has no tag ${name}` : `no ${tagPrefix}X.Y.Z tag yet: S-10 runs after the first release tag` });
        continue;
      }
      const orig = refs.get(ref);
      await must(["fetch", "--quiet", "--depth=1", remote, `+${ref}:${ref}`]);
      const commit = await must(["rev-parse", `${ref}^{commit}`]);
      const tree = await must(["rev-parse", `${ref}^{tree}`]);
      // Same files as the tagged commit: if the move goes through, a Mac that syncs before the restore installs nothing new.
      const same = await must(["commit-tree", tree, "-p", commit, "-m", `chore: ${note}`], ident);
      const move = classify(await push(`+${same}:${ref}`));
      const r = { id: which, ref, move: move.outcome, outcome: move.outcome, detail: `move: ${move.detail ?? "went through"}` };
      if (move.outcome === "accepted") {
        const back = await push(`+${orig}:${ref}`);
        r.restore = back.ok ? `${ref} put back on ${orig}` : `FAILED to put ${ref} back on ${orig}: ${back.stderr.trim().slice(-200)}`;
        r.detail += "; delete not tried while tags can be moved";
      } else if (move.outcome === "refused") {
        const del = classify(await push(`:${ref}`));
        r.delete = del.outcome;
        r.detail += `; delete: ${del.detail ?? "went through"}`;
        if (del.outcome === "accepted") {
          const back = await push(`${orig}:${ref}`);
          r.restore = back.ok ? `${ref} created again on ${orig}` : `FAILED to create ${ref} again on ${orig}: ${back.stderr.trim().slice(-200)}`;
        }
        r.outcome = del.outcome;
      }
      results.push(r);
    }
  }
  return { results, leftovers };
}

/** 0 all refused; 4 all that ran refused, some skipped; 1 otherwise. */
export const exitCode = (results) => {
  if (results.some((r) => r.outcome !== "refused" && r.outcome !== "skipped")) return 1;
  return results.some((r) => r.outcome === "skipped") ? 4 : 0;
};

function usage(msg) {
  console.error(`ruleset-probe: ${msg}\nUsage: node bin/ruleset-probe.mjs --repo <target repo> [--id <run id>] [--only S-3,S-4,S-10,S-11] [--tag <release tag>] [--config <file>] [--token-file <file> --askpass <file>] [--remote <url>] [--out <file>]`);
  process.exit(2);
}

async function main() {
  let o;
  try {
    ({ values: o } = parseArgs({ options: {
      repo: { type: "string" }, id: { type: "string" }, only: { type: "string" }, tag: { type: "string" }, config: { type: "string" },
      "token-file": { type: "string" }, askpass: { type: "string" }, remote: { type: "string" }, out: { type: "string" },
    } }));
  } catch (err) {
    usage(err.message);
  }
  const config = JSON.parse(readFileSync(o.config ?? join(ROOT, "config/factory.json"), "utf8"));
  const repos = [...new Set(Object.values(config.targets ?? {}))];
  if (!repos.includes(o.repo)) usage(`--repo: one of ${repos.join(", ")}`);
  const id = o.id ?? Date.now().toString(36);
  if (!ID_RE.test(id)) usage("--id: 1-40 letters, digits, - or _");
  const only = o.only ? o.only.split(",").map((s) => s.trim()) : PROBES;
  if (!only.length || only.some((p) => !PROBES.includes(p))) usage(`--only: some of ${PROBES.join(",")}`);
  const tagPrefix = config.tagPrefixByRepo?.[o.repo] ?? config.tagPrefix ?? "Ver";
  if (o.tag !== undefined && !new RegExp(`^${escapeRe(tagPrefix)}\\d+\\.\\d+\\.\\d+$`).test(o.tag)) usage(`--tag: a ${tagPrefix}X.Y.Z tag`);
  if (Boolean(o["token-file"]) !== Boolean(o.askpass)) usage("--token-file and --askpass go together");
  if (!o["token-file"] && !o.remote) usage("--token-file and --askpass: the publishing App's token (git's own credentials only with --remote)");
  const env = o["token-file"] ? gitEnv({ tokenFile: o["token-file"], askpass: o.askpass }) : { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  const dir = mkdtempSync(join(tmpdir(), "sf-probe-"));
  let report;
  try {
    const remote = o.remote ?? `https://github.com/${config.owner}/${o.repo}.git`;
    const r = await probe(gitIn(dir, env), dir, {
      remote, branch: config.git?.branch ?? "main", id, tagPrefix, only, tag: o.tag ?? null,
      user: config.git?.user ?? "skill-factory-bot", email: config.git?.email ?? "skill-factory-bot@users.noreply.github.com",
    });
    report = { repo: o.repo, id, ...r, exit: exitCode(r.results) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  for (const r of report.results) console.log(`${r.id.padEnd(5)} ${r.outcome.padEnd(8)} ${r.ref ?? "-"}  ${r.detail ?? ""}${r.restore ? `  [${r.restore}]` : ""}`);
  if (report.leftovers.length) console.log(`leftovers for an admin to remove: ${report.leftovers.join(" ")}`);
  if (o.out) writeFileSync(o.out, `${JSON.stringify(report, null, 2)}\n`);
  process.exitCode = report.exit;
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
    console.error(`ruleset-probe: ${String(err?.message ?? err).slice(0, 600)}`);
    process.exit(1);
  });
}
