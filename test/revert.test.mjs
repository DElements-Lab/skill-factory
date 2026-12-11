// sf_revert (bin/revert-skill.mjs) against a real git remote on disk: a dept-mkt-ecom-like repo with a human skill under
// shopee/skills/ and two factory skills under skills/tiktok-auto/, released as skills/v1.0.0 and skills/v1.0.1.
// The trusted validator is the repo's own copy (tools/validate-skills.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { addAssignments, dropAssignments, restoreTo, revertSkill } from "../bin/revert-skill.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ID = ["-c", "user.name=test", "-c", "user.email=test@example.com"];
const sh = (args, cwd) => execFileSync("git", ["-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8" });
const git = async (args, cwd) => sh(args, cwd);
const skillMd = (name, body) => `---\nname: ${name}\ndescription: "${body}"\n---\n\n# ${name}\n`;
const write = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

/** A bare remote with two releases: v1.0.0 (alpha first copy, beta), v1.0.1 (alpha second copy). */
function remote() {
  const base = mkdtempSync(join(tmpdir(), "sf-revert-"));
  const bare = join(base, "origin.git");
  const work = join(base, "work");
  sh(["init", "--quiet", "--bare", "--initial-branch=main", bare]);
  sh(["init", "--quiet", "--initial-branch=main", work]);
  write(join(work, "skills/shopee/shop-listing/SKILL.md"), skillMd("shop-listing", "Write Shopee listings."));
  write(join(work, "skills/tiktok-auto/alpha/SKILL.md"), skillMd("alpha", "First copy."));
  write(join(work, "skills/tiktok-auto/alpha/data.bin"), Buffer.from([0, 255, 1, 254]));
  write(join(work, "skills/tiktok-auto/beta/SKILL.md"), skillMd("beta", "Beta skill."));
  write(join(work, "assignments.conf"), "# header\nshopee system_coder\ntiktok-auto main\n");
  sh(["add", "-A"], work);
  sh([...ID, "commit", "--quiet", "-m", "one"], work);
  sh(["tag", "skills/v1.0.0"], work);
  write(join(work, "skills/tiktok-auto/alpha/SKILL.md"), skillMd("alpha", "Second copy."));
  sh(["rm", "--quiet", "skills/tiktok-auto/alpha/data.bin"], work);
  sh(["add", "-A"], work);
  sh([...ID, "commit", "--quiet", "-m", "two"], work);
  sh(["tag", "skills/v1.0.1"], work);
  sh(["push", "--quiet", "--tags", bare, "main"], work);
  return bare;
}

const params = (bare, more) => ({
  remote: bare, repo: "dept-mkt-ecom", branch: "main", autoGroup: "auto", tagPrefix: "skills/v", reason: "test",
  validator: join(ROOT, "tools/validate-skills.mjs"), node: process.execPath, user: "bot", email: "bot@example.com", dryRun: false, ...more,
});
const tags = (bare) => sh(["tag", "-l"], bare).trim().split("\n");
const show = (bare, path) => sh(["show", `main:${path}`], bare);

test("assignment lines: drop by first field, add back what the old file had", () => {
  const text = "# header\nshopee system_coder\ntiktok-auto main # bot\nalpha main\n";
  assert.deepEqual(dropAssignments(text, ["tiktok-auto", "alpha"]), { text: "# header\nshopee system_coder\n", removed: ["tiktok-auto main # bot", "alpha main"] });
  assert.deepEqual(addAssignments("shopee system_coder\n", text, ["tiktok-auto"]), { text: "shopee system_coder\ntiktok-auto main\n", added: ["tiktok-auto main"] });
  assert.deepEqual(addAssignments(text, text, ["tiktok-auto"]).added, []);
});

test("dry run: says what would go and the next tag, pushes nothing", async () => {
  const bare = remote();
  const before = sh(["rev-parse", "main"], bare);
  const r = await revertSkill(git, params(bare, { slug: "alpha", dryRun: true }));
  assert.deepEqual([r.action, r.tag, r.pushed, r.removedLines], ["remove", "skills/v1.0.2", false, []]);
  assert.match(r.stat, /skills\/tiktok-auto\/alpha\/SKILL\.md/);
  assert.equal(sh(["rev-parse", "main"], bare), before);
  assert.deepEqual(tags(bare), ["skills/v1.0.0", "skills/v1.0.1"]);
});

test("remove, then remove the group's last skill (its line goes too), then restore an old copy; old tags stay", async () => {
  const bare = remote();
  const beta = await revertSkill(git, params(bare, { slug: "beta" }));
  assert.deepEqual([beta.tag, beta.pushed, beta.removedLines], ["skills/v1.0.2", true, []]);
  assert.match(sh(["log", "-1", "--format=%B", "main"], bare), /^revert\(skills\): remove beta\n\nReason: test/);

  const alpha = await revertSkill(git, params(bare, { slug: "alpha" }));
  assert.deepEqual([alpha.tag, alpha.removedLines], ["skills/v1.0.3", ["tiktok-auto main"]]);
  assert.equal(show(bare, "assignments.conf"), "# header\nshopee system_coder\n");
  assert.ok(!sh(["ls-tree", "-r", "--name-only", "main"], bare).includes("tiktok-auto"));

  const back = await revertSkill(git, params(bare, { slug: "alpha", restore: "1.0.0" }));
  assert.deepEqual([back.action, back.from, back.tag, back.addedLines], ["restore", "skills/v1.0.0", "skills/v1.0.4", ["tiktok-auto main"]]);
  assert.match(show(bare, "skills/tiktok-auto/alpha/SKILL.md"), /First copy/);
  assert.equal(sh(["rev-parse", "main:skills/tiktok-auto/alpha/data.bin"], bare), sh(["rev-parse", "skills/v1.0.0:skills/tiktok-auto/alpha/data.bin"], bare));
  assert.equal(show(bare, "assignments.conf"), "# header\nshopee system_coder\ntiktok-auto main\n");
  assert.equal(show(bare, "skills/shopee/shop-listing/SKILL.md"), skillMd("shop-listing", "Write Shopee listings."));
  assert.deepEqual(tags(bare), ["skills/v1.0.0", "skills/v1.0.1", "skills/v1.0.2", "skills/v1.0.3", "skills/v1.0.4"]);
});

test("restore over the current copy swaps it for the old one; restoring what is already there is refused", async () => {
  const bare = remote();
  const r = await revertSkill(git, params(bare, { slug: "alpha", restore: "1.0.0" }));
  assert.equal(r.tag, "skills/v1.0.2");
  assert.match(show(bare, "skills/tiktok-auto/alpha/SKILL.md"), /First copy/);
  await assert.rejects(revertSkill(git, params(bare, { slug: "alpha", restore: "1.0.0" })), /nothing to change/);
});

test("refused: a human-written skill, an unknown skill, a tag that does not exist", async () => {
  const bare = remote();
  await assert.rejects(revertSkill(git, params(bare, { slug: "shop-listing" })), /no factory skill of that name/);
  await assert.rejects(revertSkill(git, params(bare, { slug: "gamma" })), /no factory skill of that name/);
  await assert.rejects(revertSkill(git, params(bare, { slug: "alpha", restore: "9.9.9" })), /no tag skills\/v9\.9\.9/);
  await assert.rejects(revertSkill(git, params(bare, { slug: "shop-listing", restore: "1.0.0" })), /not a factory skill at skills\/v1\.0\.0/);
  assert.deepEqual(tags(bare), ["skills/v1.0.0", "skills/v1.0.1"]);
});

test("command line: a repo that is not a target, a bad restore or reason stops before any git call", () => {
  const cli = (...args) => spawnSync(process.execPath, [join(ROOT, "bin/revert-skill.mjs"), ...args], { encoding: "utf8" });
  for (const [args, msg] of [
    [["--repo", "dept-other", "--slug", "alpha", "--reason", "bad skill"], /--repo: one of/],
    [["--repo", "dept-mkt-ecom", "--slug", "alpha", "--reason", "bad skill", "--restore", "beta@1.0.0"], /same slug/],
    [["--repo", "dept-mkt-ecom", "--slug", "alpha", "--reason", "bad skill", "--restore", "alpha@latest"], /<slug>@<X\.Y\.Z>/],
    [["--repo", "dept-mkt-ecom", "--slug", "alpha", "--reason", "two\nlines"], /--reason/],
  ]) {
    const r = cli(...args);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, msg);
  }
});

test("a repo split into platforms: a skill moves with the split, restore puts an older copy where it lives now", async () => {
  const base = mkdtempSync(join(tmpdir(), "sf-revert-split-"));
  const [bare, work] = [join(base, "origin.git"), join(base, "work")];
  sh(["init", "--quiet", "--bare", "--initial-branch=main", bare]);
  sh(["init", "--quiet", "--initial-branch=main", work]);
  const commit = (m, tag) => {
    sh(["add", "-A"], work);
    sh([...ID, "commit", "--quiet", "-m", m], work);
    sh(["tag", tag], work);
  };
  write(join(work, "skills/tiktok-auto/alpha/SKILL.md"), skillMd("alpha", "First copy."));
  write(join(work, "skills/tiktok-auto/alpha/PROVENANCE.md"), "# Provenance\n");
  write(join(work, "assignments.conf"), "tiktok-auto main\n");
  commit("one", "skills/v1.0.0");
  mkdirSync(join(work, "tiktok/skills"), { recursive: true });
  sh(["mv", "skills/tiktok-auto/alpha", "tiktok/skills/alpha"], work);
  write(join(work, "tiktok/skills/alpha/SKILL.md"), skillMd("alpha", "Second copy."));
  write(join(work, "tiktok/skills/by-hand/SKILL.md"), skillMd("by-hand", "A person wrote this."));
  write(join(work, "assignments.conf"), "tiktok main\n");
  commit("split", "skills/v1.0.1");
  sh(["push", "--quiet", "--tags", bare, "main"], work);
  const config = { targets: { tiktok: "dept-mkt-ecom" }, groups: { tiktok: "tiktok" }, autoGroup: "auto", places: { tiktok: [{ path: "tiktok/skills" }] } };
  const p = (more) => params(bare, { folderFor: (at) => restoreTo(config, "dept-mkt-ecom", at), ...more });

  await assert.rejects(revertSkill(git, p({ slug: "by-hand" })), /no factory skill of that name/);
  const gone = await revertSkill(git, p({ slug: "alpha" }));
  assert.deepEqual([gone.tag, gone.removedLines], ["skills/v1.0.2", []]);
  const back = await revertSkill(git, p({ slug: "alpha", restore: "1.0.0" }));
  assert.deepEqual([back.tag, back.addedLines], ["skills/v1.0.3", []]);
  assert.match(show(bare, "tiktok/skills/alpha/SKILL.md"), /First copy/);
  assert.ok(!sh(["ls-tree", "-r", "--name-only", "main"], bare).includes("tiktok-auto"));
  assert.equal(show(bare, "assignments.conf"), "tiktok main\n");
});
