// One repo for bot skills: the bot publishes into skill-factory's own main branch, each target into
// skills/<group prefix>-auto with its own assignment id, tagged auto/vX.Y.Z; names are checked against every repo the
// Macs install from (dedupRepos). Git is faked (clone = copy of a tree, add = snapshot); the trusted validator is real.
// The last two tests need trees: SIM_REPOS_DIR (clones of the dept-* repos side by side), SIM_SEED_REPO (a skill-factory
// tree that already holds a bot skill "factory-it-demo") and SIM_VALIDATOR (dept-it's tools/validate-skills.mjs).
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { namesByRepo, nextTag, publishRepo, releaseUnit } from "../lib/publish.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(readFileSync(join(ROOT, "config/factory.json"), "utf8"));
const SEED = process.env.SIM_SEED_REPO;
const REPOS = process.env.SIM_REPOS_DIR;
const VALIDATOR = process.env.SIM_VALIDATOR;
const tmp = (p) => mkdtempSync(join(tmpdir(), p));
const noGit = (src) => basename(src) !== ".git";

test("releaseUnit: every target into skill-factory, a <prefix>-auto group and an assignment id each", () => {
  assert.deepEqual(releaseUnit(config, "it"), { repo: "skill-factory", group: "it-auto", agent: "system_coder" });
  assert.deepEqual(releaseUnit(config, "manager"), { repo: "skill-factory", group: "manager-auto", agent: "manager" });
  assert.deepEqual(releaseUnit(config, "shopee"), { repo: "skill-factory", group: "ecom-shopee-auto", agent: "system_coder" });
  assert.deepEqual(releaseUnit(config, "content"), { repo: "skill-factory", group: "social-auto", agent: "system_coder" });
  // Without groups the old layout stays: one repo per target, autoGroup.
  assert.deepEqual(releaseUnit({ ...config, groups: undefined, targets: { it: "IT-skills" } }, "it"), { repo: "IT-skills", group: "auto", agent: "system_coder" });
});

test("groups: each is matched by the group prefix a Mac profile lists (skills-sync: equal, or <prefix>- at the start)", () => {
  const takes = (prefix, group) => group === prefix || group.startsWith(`${prefix}-`);
  const profiles = { it: ["it", "common", "manager"], shopee: ["it", "common", "ecom-common", "ecom-shopee"], tiktok: ["it", "common", "ecom-common", "ecom-tiktok"], content: ["it", "common", "social"] };
  const on = (mac) => Object.keys(config.targets).filter((t) => profiles[mac].some((p) => takes(p, releaseUnit(config, t).group)));
  assert.deepEqual(on("it"), ["it", "common", "manager"]);
  assert.deepEqual(on("shopee"), ["it", "shopee", "common"]);
  assert.deepEqual(on("tiktok"), ["it", "tiktok", "common"]);
  assert.deepEqual(on("content"), ["it", "content", "common"]);
});

test("nextTag: auto/v prefix, Ver stays the default", () => {
  assert.equal(nextTag([""], "auto/v"), "auto/v1.0.0");
  assert.equal(nextTag(["auto/v1.0.9", "auto/v1.0.10", "factory/v3.0.0", "Ver9.9.9"], "auto/v"), "auto/v1.0.11");
  assert.equal(nextTag(["Ver1.0.4", "auto/v7.0.0"]), "Ver1.0.5");
});

test("config: dedupRepos covers every target repo, the read token is not the write token", () => {
  assert.ok(Object.values(config.targets).every((r) => config.dedupRepos.includes(r)));
  assert.notEqual(config.git.readTokenFile, config.git.tokenFile);
  assert.equal(config.tagPrefix, "auto/v");
});

test("namesByRepo over dedupRepos: each repo cloned once with the runner given", { skip: !REPOS || !SEED }, async () => {
  const clones = [];
  const reader = async (args) => {
    if (args[0] === "clone") {
      const repo = args.at(-2).match(/\/([\w.-]+)\.git$/)[1];
      clones.push(repo);
      const src = repo === "skill-factory" ? SEED : join(REPOS, repo);
      if (existsSync(src)) cpSync(src, args.at(-1), { recursive: true, filter: noGit });
      else mkdirSync(args.at(-1), { recursive: true });
    }
    return "";
  };
  const names = await namesByRepo(reader, config.owner, [...config.dedupRepos, ...Object.values(config.targets)]);
  assert.deepEqual(clones, config.dedupRepos);
  assert.ok(names.get("dept-it").has("paygate-engineering"), "a human skill of dept-it is seen");
  assert.ok(names.get("skill-factory").has("factory-it-demo"), "a bot skill already published is seen");
  // What bin/factory.mjs refuses: a name used in a repo other than the target's.
  const elsewhere = (slug, target) => [...names].filter(([repo, set]) => repo !== config.targets[target] && set.has(slug)).map(([r]) => r);
  assert.deepEqual([elsewhere("paygate-engineering", "it"), elsewhere("factory-it-demo", "it")], [["dept-it"], []]);
});

test("publishRepo into skill-factory main (code + skills): it-auto and manager-auto, assignments, auto/v tags, validator OK", { skip: !SEED || !VALIDATOR }, async () => {
  const snaps = tmp("sf-snap-");
  let tags = "factory/v1.0.0\n";  // a code release on the same repo must not count
  const publishTarget = async (target, slug) => {
    const skill = join(tmp("sf-skill-"), slug);
    mkdirSync(skill);
    writeFileSync(join(skill, "SKILL.md"), `---\nname: ${slug}\ndescription: "Test skill for ${target}."\n---\n\n# ${slug}\n`);
    const snap = join(snaps, target);
    const calls = [];
    const git = async (args, cwd) => {
      calls.push(args.join(" "));
      if (args[0] === "clone") cpSync(SEED, args.at(-1), { recursive: true, filter: noGit });
      if (args[0] === "add") cpSync(cwd, snap, { recursive: true });
      if (args[0] === "tag" && args[1] === "-l") return tags.split("\n").filter((t) => t.startsWith(args[2].replace(/\*$/, ""))).join("\n");
      if (args[0] === "tag") tags += `${args[1]}\n`;
      return { "rev-parse HEAD": "abc123\n" }[args.slice(0, 2).join(" ")] ?? "";
    };
    const r = await publishRepo(git, { owner: config.owner, ...releaseUnit(config, target), branch: config.git.branch, tagPrefix: config.tagPrefix,
      skills: [{ slug, dir: skill }], validator: VALIDATOR, node: process.execPath, user: "bot", email: "bot@example.com", dryRun: false });
    return { r, snap, calls };
  };
  const it = await publishTarget("it", "factory-it-new");
  const mg = await publishTarget("manager", "factory-manager-new");
  assert.deepEqual([it.r.repo, it.r.tag, mg.r.repo, mg.r.tag], ["skill-factory", "auto/v1.0.0", "skill-factory", "auto/v1.0.1"]);
  assert.ok(it.calls.includes("clone --quiet --branch main https://github.com/ithelpdesk-delements/skill-factory.git " + it.calls[0].split(" ").at(-1)));
  assert.ok(it.calls.includes("push --quiet origin HEAD:main") && it.calls.includes("push --quiet origin auto/v1.0.0"));
  assert.ok(readFileSync(join(it.snap, "skills/it-auto/factory-it-new/SKILL.md"), "utf8").includes("factory-it-new"));
  assert.ok(readFileSync(join(it.snap, "bin/factory.mjs"), "utf8").length > 0, "the release tree is the whole repo, code included");
  assert.match(readFileSync(join(mg.snap, "assignments.conf"), "utf8"), /^manager-auto manager$/m);
});
