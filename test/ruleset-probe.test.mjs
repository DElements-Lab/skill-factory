// G3 ruleset probe (bin/ruleset-probe.mjs) against git remotes on disk. A pre-receive hook stands in for GitHub's rulesets
// (§7: restricted file paths tools/ and assignments.conf; tags: only skills/v* may be created, none moved or deleted) and
// answers with GitHub's GH013 wording. Without the hook every write goes through, which is what the probe must catch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { exitCode, gitIn, oldestTag, probe } from "../bin/ruleset-probe.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ID = ["-c", "user.name=test", "-c", "user.email=test@example.com"];
const sh = (args, cwd) => execFileSync("git", ["-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8" });
const write = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

/** pre-receive hook: "rulesets" (G3 as planned), "updates-only" (tag deletes not refused), "no-rights" (not a ruleset). */
const hook = (mode) => `#!/bin/sh
z=0000000000000000000000000000000000000000
bad=0
while read old new ref; do
  why=""
  ${mode === "no-rights" ? 'echo "Permission to DElements-Lab/dept-mkt-ecom.git denied to sf-publish[bot]." >&2; exit 1' : ":"}
  case "$ref" in
    refs/tags/*)
      if [ "$new" = "$z" ]; then ${mode === "updates-only" ? ":" : 'why="Cannot delete this protected ref."'}
      elif [ "$old" != "$z" ]; then why="Cannot update this protected ref."
      else case "$ref" in refs/tags/skills/v*) ;; *) why="Cannot create ref due to creations being restricted." ;; esac
      fi ;;
    *)
      if [ "$new" != "$z" ] && git log --format= --name-only "$new" --not --all | grep -qE '^(tools/|assignments[.]conf$)'; then
        why="Push cannot contain restricted file paths."
      fi ;;
  esac
  if [ -n "$why" ]; then
    echo "error: GH013: Repository rule violations found for $ref." >&2
    echo "- $why" >&2
    bad=1
  fi
done
exit $bad
`;

/** A dept-mkt-ecom-like bare remote: main with assignments.conf, skills/v1.0.0 (annotated) and skills/v1.0.1. */
function remote({ mode = null, tags = true } = {}) {
  const base = mkdtempSync(join(tmpdir(), "sf-probe-test-"));
  const bare = join(base, "origin.git");
  const work = join(base, "work");
  sh(["init", "--quiet", "--bare", "--initial-branch=main", bare]);
  sh(["init", "--quiet", "--initial-branch=main", work]);
  write(join(work, "assignments.conf"), "# header\nshopee system_coder\n");
  write(join(work, "shopee/skills/shop-listing/SKILL.md"), "---\nname: shop-listing\ndescription: \"x\"\n---\n");
  sh(["add", "-A"], work);
  sh([...ID, "commit", "--quiet", "-m", "one"], work);
  if (tags) sh([...ID, "tag", "-a", "-m", "release", "skills/v1.0.0"], work);
  write(join(work, "shopee/skills/shop-listing/SKILL.md"), "---\nname: shop-listing\ndescription: \"y\"\n---\n");
  sh([...ID, "commit", "--quiet", "-a", "-m", "two"], work);
  if (tags) sh(["tag", "skills/v1.0.1"], work);
  sh(["push", "--quiet", "--tags", bare, "main"], work);
  if (mode) writeFileSync(join(bare, "hooks/pre-receive"), hook(mode), { mode: 0o755 });
  return bare;
}

const run = (bare, opts = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "sf-probe-run-"));
  return probe(gitIn(dir, { ...process.env, GIT_TERMINAL_PROMPT: "0" }), dir, {
    remote: bare, id: "t1", tagPrefix: "skills/v", user: "skill-factory-bot", email: "bot@example.com", ...opts,
  });
};
const refsOf = (bare) => sh(["for-each-ref", "--format=%(objectname) %(refname)"], bare);
const byId = (results) => Object.fromEntries(results.map((r) => [r.id, r]));

test("oldestTag picks the lowest X.Y.Z of the prefix; exitCode: 0 all refused, 4 some skipped, 1 otherwise", () => {
  const refs = new Map([["refs/tags/skills/v1.10.0", "a"], ["refs/tags/skills/v1.9.3", "b"], ["refs/tags/skills/v1.9.3^{}", "c"], ["refs/tags/kit/v0.0.1", "d"]]);
  assert.equal(oldestTag(refs, "skills/v"), "skills/v1.9.3");
  assert.equal(oldestTag(new Map(), "skills/v"), null);
  assert.equal(exitCode([{ outcome: "refused" }, { outcome: "refused" }]), 0);
  assert.equal(exitCode([{ outcome: "refused" }, { outcome: "skipped" }]), 4);
  assert.equal(exitCode([{ outcome: "refused" }, { outcome: "error" }]), 1);
  assert.equal(exitCode([{ outcome: "accepted" }, { outcome: "skipped" }]), 1);
});

test("with the G3 rulesets every probe is refused (GH013) and the remote is unchanged", async () => {
  const bare = remote({ mode: "rulesets" });
  const before = refsOf(bare);
  const { results, leftovers } = await run(bare);
  const r = byId(results);
  assert.deepEqual(results.map((x) => [x.id, x.outcome]), [["S-3", "refused"], ["S-11", "refused"], ["S-4", "refused"], ["S-10", "refused"]]);
  assert.match(r["S-3"].detail, /restricted file paths/);
  assert.equal(r["S-3"].ref, "refs/heads/sf-probe/t1-s3");
  assert.match(r["S-4"].detail, /creations being restricted/);
  assert.equal(r["S-10"].ref, "refs/tags/skills/v1.0.0");
  assert.equal(r["S-10"].move, "refused");
  assert.equal(r["S-10"].delete, "refused");
  assert.match(r["S-10"].detail, /update this protected ref.*delete this protected ref/);
  assert.deepEqual(leftovers, []);
  assert.equal(refsOf(bare), before);
  assert.equal(exitCode(results), 0);
});

test("without rulesets the writes go through: listed as leftovers, a moved release tag is put back at once", async () => {
  const bare = remote();
  const tagBefore = sh(["rev-parse", "refs/tags/skills/v1.0.0"], bare);
  const { results, leftovers } = await run(bare);
  const r = byId(results);
  assert.deepEqual(results.map((x) => x.outcome), ["accepted", "accepted", "accepted", "accepted"]);
  assert.deepEqual(leftovers, ["refs/heads/sf-probe/t1-s3", "refs/heads/sf-probe/t1-s11", "refs/tags/kit/v9.9.9"]);
  assert.match(sh(["show", "sf-probe/t1-s11:assignments.conf"], bare), /^# header\nshopee system_coder\n# sf-probe t1: /);
  assert.equal(sh(["ls-tree", "--name-only", "sf-probe/t1-s3", "tools/"], bare).trim(), "tools/sf-probe-t1.txt");
  // The annotated tag object is back, and the delete was not tried while tags could still be moved.
  assert.equal(sh(["rev-parse", "refs/tags/skills/v1.0.0"], bare), tagBefore);
  assert.match(r["S-10"].restore, /put back on/);
  assert.equal(r["S-10"].delete, undefined);
  assert.equal(exitCode(results), 1);
});

test("a delete that goes through is created again; a refusal that is not a ruleset is an error, not a pass", async () => {
  const bare = remote({ mode: "updates-only" });
  const tagBefore = sh(["rev-parse", "refs/tags/skills/v1.0.0"], bare);
  const s10 = byId((await run(bare, { only: ["S-10"] })).results)["S-10"];
  assert.deepEqual([s10.move, s10.delete, s10.outcome], ["refused", "accepted", "accepted"]);
  assert.match(s10.restore, /created again on/);
  assert.equal(sh(["rev-parse", "refs/tags/skills/v1.0.0"], bare), tagBefore);

  const denied = remote({ mode: "no-rights", tags: false });
  const { results } = await run(denied);
  assert.deepEqual(results.map((x) => [x.id, x.outcome]), [["S-3", "error"], ["S-11", "error"], ["S-4", "error"], ["S-10", "skipped"]]);
  assert.match(byId(results)["S-3"].detail, /Permission to .* denied/);
  assert.match(byId(results)["S-10"].detail, /no skills\/vX\.Y\.Z tag yet/);
  assert.equal(exitCode(results), 1);
});

test("CLI: report file and exit code; without a token it refuses to run against GitHub", () => {
  const bare = remote({ mode: "rulesets" });
  const out = join(mkdtempSync(join(tmpdir(), "sf-probe-out-")), "report.json");
  const cli = (args) => spawnSync(process.execPath, [join(ROOT, "bin/ruleset-probe.mjs"), ...args], { encoding: "utf8" });
  const ok = cli(["--repo", "dept-mkt-ecom", "--remote", bare, "--id", "cli1", "--out", out]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /^S-3 +refused +refs\/heads\/sf-probe\/cli1-s3/m);
  const report = JSON.parse(readFileSync(out, "utf8"));
  assert.equal(report.repo, "dept-mkt-ecom");
  assert.equal(report.exit, 0);
  assert.equal(report.results.length, 4);

  const notag = cli(["--repo", "dept-mkt-ecom", "--remote", remote({ mode: "rulesets", tags: false }), "--id", "cli2"]);
  assert.equal(notag.status, 4, notag.stderr);
  assert.equal(cli(["--repo", "dept-mkt-ecom"]).status, 2);
  assert.equal(cli(["--repo", "nope", "--remote", bare]).status, 2);
  assert.equal(cli(["--repo", "dept-mkt-ecom", "--remote", bare, "--only", "S-9"]).status, 2);
});
