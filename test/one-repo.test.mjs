// Where bot skills go (G4 of SKILL-FACTORY.md): tiktok into dept-mkt-ecom, content into dept-mkt-social, tagged skills/vX.Y.Z;
// common and manager stay in skill-factory's own main branch, tagged auto/vX.Y.Z. Each target goes into
// skills/<group prefix>-auto with its own assignment id; names are checked against every repo the Macs install from
// (dedupRepos). Git is faked (clone = copy of a tree, add = snapshot); the trusted validator is real.
// The last two tests need trees: SIM_REPOS_DIR (clones of the dept-* repos side by side), SIM_SEED_REPO (a skill-factory
// tree that already holds a bot skill "factory-common-demo") and SIM_VALIDATOR (dept-it's tools/validate-skills.mjs).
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

test("releaseUnit: each department's repo, skill-factory for common and manager; the platform or team folder of a split repo, else skills/<prefix>-auto", () => {
  assert.deepEqual(releaseUnit(config, "tiktok"), { repo: "dept-mkt-ecom", path: "tiktok/skills", group: "tiktok", agent: "main", tagPrefix: "skills/v" });
  assert.deepEqual(releaseUnit(config, "content"), { repo: "dept-mkt-social", path: "shared/skills", group: "shared", agent: "main", tagPrefix: "skills/v" });
  assert.deepEqual(releaseUnit(config, "it"), { repo: "dept-it", path: "skills/it-auto", group: "it-auto", agent: "main", tagPrefix: "skills/v" });
  assert.deepEqual(releaseUnit(config, "hr"), { repo: "dept-hr-admin", path: "skills/hr-auto", group: "hr-auto", agent: "main", tagPrefix: "skills/v" });
  assert.deepEqual(releaseUnit(config, "production"), { repo: "dept-production", path: "teams/video-production-house/skills", group: "video-production-house", agent: "main", tagPrefix: "skills/v" });
  assert.deepEqual(releaseUnit(config, "manager"), { repo: "skill-factory", path: "skills/manager-auto", group: "manager-auto", agent: "manager", tagPrefix: "auto/v" });
  // Every department's skills go to its own repo (10/12); only common and manager stay in skill-factory.
  assert.deepEqual(releaseUnit(config, "shopee"), { repo: "dept-mkt-ecom", path: "shopee/skills", group: "shopee", agent: "main", tagPrefix: "skills/v" });
  assert.deepEqual(["scm", "fad", "fashion"].map((t) => [releaseUnit(config, t).repo, releaseUnit(config, t).path]),
    [["dept-scm-logistic", "skills/scm-auto"], ["dept-fad-acc", "skills/fad-auto"], ["dept-fashion-production", "skills/fashion-auto"]]);
  // The skill picks the folder: one place matching takes it, none or several leave it in the department's default.
  const at = (t, text) => releaseUnit(config, t, text).path;
  assert.deepEqual([at("production", "contrast-first-brand-palette Drafts WCAG-compliant brand color scales, palettes"), at("production", "motion-video-style-brief"),
    at("production", "elevenlabs voiceover"), at("production", "Video script with voiceover and a poster")],
  ["teams/graphic/skills", "teams/video-production-house/skills", "teams/music/skills", "teams/video-production-house/skills"]);
  assert.deepEqual([at("content", "TikTok hook ideas"), at("content", "Plan Facebook posts"), at("content", "YouTube titles"), at("content", "Content calendar for TikTok and YouTube")],
    ["tiktok/skills", "meta/skills", "youtube/skills", "shared/skills"]);
  // Without groups or a per-repo prefix the old layout stays: one repo per target, autoGroup, tagPrefix.
  assert.deepEqual(releaseUnit({ ...config, groups: undefined, tagPrefixByRepo: undefined, targets: { it: "IT-skills" } }, "it"),
    { repo: "IT-skills", path: "skills/auto", group: "auto", agent: "main", tagPrefix: "skills/v" });
});

test("groups: each Mac takes its targets from the repo and tags it reads, by group prefix (skills-sync: equal, or <prefix>- at the start)", () => {
  const takes = (prefix, group) => group === prefix || group.startsWith(`${prefix}-`);
  // SKILL-FACTORY.md §2.2; the profiles are dept-it programs/harness-ops/macmini/machines/*.conf.
  const macs = {
    it: { repo: "skill-factory", tags: "auto/v", groups: ["it", "common", "manager"] },
    itDept: { repo: "dept-it", tags: "skills/v", groups: ["it"] },
    shopee: { repo: "dept-mkt-ecom", tags: "skills/v", groups: ["shopee"] },
    tiktok: { repo: "dept-mkt-ecom", tags: "skills/v", groups: ["tiktok"] },
    content: { repo: "dept-mkt-social", tags: "skills/v", groups: ["tiktok", "meta", "youtube", "shared"] },
  };
  const on = (mac) => Object.keys(config.targets).filter((t) => {
    const u = releaseUnit(config, t);
    return u.repo === macs[mac].repo && u.tagPrefix === macs[mac].tags && macs[mac].groups.some((p) => takes(p, u.group));
  });
  assert.deepEqual(on("it"), ["common", "manager"]);
  assert.deepEqual(on("itDept"), ["it"]);
  assert.deepEqual(on("shopee"), ["shopee"]);
  assert.deepEqual(on("tiktok"), ["tiktok"]);
  assert.deepEqual(on("content"), ["content"]);
});

test("nextTag: auto/v prefix, Ver stays the default", () => {
  assert.equal(nextTag([""], "auto/v"), "auto/v1.0.0");
  assert.equal(nextTag(["auto/v1.0.9", "auto/v1.0.10", "factory/v3.0.0", "Ver9.9.9"], "auto/v"), "auto/v1.0.11");
  assert.equal(nextTag(["Ver1.0.4", "auto/v7.0.0"]), "Ver1.0.5");
});

test("config: dedupRepos covers every target repo, the read token is not the write token", () => {
  // A waiting target's repo is out: the Apps are not installed there, and one unreachable repo stops the whole night's token.
  assert.ok(Object.entries(config.targets).every(([t, r]) => config.dedupRepos.includes(r) !== config.waiting.includes(t)));
  assert.notEqual(config.git.readTokenFile, config.git.tokenFile);
  assert.equal(config.tagPrefix, "skills/v");
  assert.deepEqual(config.tagPrefixByRepo, { "skill-factory": "auto/v" });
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
  const repos = [...config.dedupRepos, ...Object.values(config.targets)];
  const names = await namesByRepo(reader, config.owner, repos);
  assert.deepEqual(clones, [...new Set(repos)]);
  assert.ok(names.get("dept-it").has("paygate-engineering"), "a human skill of dept-it is seen");
  assert.ok(names.get("skill-factory").has("factory-common-demo"), "a bot skill already published is seen");
  // What bin/factory.mjs refuses: a name used in a repo other than the target's.
  const elsewhere = (slug, target) => [...names].filter(([repo, set]) => repo !== config.targets[target] && set.has(slug)).map(([r]) => r);
  assert.deepEqual([elsewhere("paygate-engineering", "common"), elsewhere("factory-common-demo", "common")], [["dept-it"], []]);
});

test("publishRepo into skill-factory main (code + skills): common-auto and manager-auto, assignments, auto/v tags, validator OK", { skip: !SEED || !VALIDATOR }, async () => {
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
    const r = await publishRepo(git, { owner: config.owner, ...releaseUnit(config, target), branch: config.git.branch,
      skills: [{ slug, dir: skill }], validator: VALIDATOR, node: process.execPath, user: "bot", email: "bot@example.com", dryRun: false });
    return { r, snap, calls };
  };
  const common = await publishTarget("common", "factory-common-new");
  const mg = await publishTarget("manager", "factory-manager-new");
  assert.deepEqual([common.r.repo, common.r.tag, mg.r.repo, mg.r.tag], ["skill-factory", "auto/v1.0.0", "skill-factory", "auto/v1.0.1"]);
  assert.ok(common.calls.includes("clone --quiet --branch main https://github.com/DElements-Lab/skill-factory.git " + common.calls[0].split(" ").at(-1)));
  assert.ok(common.calls.includes("push --quiet origin HEAD:main") && common.calls.includes("push --quiet origin auto/v1.0.0"));
  assert.ok(readFileSync(join(common.snap, "skills/common-auto/factory-common-new/SKILL.md"), "utf8").includes("factory-common-new"));
  assert.ok(readFileSync(join(common.snap, "bin/factory.mjs"), "utf8").length > 0, "the release tree is the whole repo, code included");
  assert.match(readFileSync(join(mg.snap, "assignments.conf"), "utf8"), /^manager-auto manager$/m);
});

test("publishRepo into a split department repo: the platform's own skills/, assignment line, skills/v tag, validator OK", async () => {
  // A dept-mkt-ecom-like tree: a platform folder with a human skill and its assignment line, no release tag yet.
  const seed = tmp("sf-dept-");
  mkdirSync(join(seed, "shopee/skills/shop-listing"), { recursive: true });
  writeFileSync(join(seed, "shopee/skills/shop-listing/SKILL.md"), "---\nname: shop-listing\ndescription: \"Write Shopee listings.\"\n---\n\n# Shop listing\n");
  writeFileSync(join(seed, "assignments.conf"), "# header\nshopee system_coder\n");
  const skill = join(tmp("sf-skill-"), "factory-tiktok-new");
  mkdirSync(skill);
  writeFileSync(join(skill, "SKILL.md"), "---\nname: factory-tiktok-new\ndescription: \"Test skill for tiktok.\"\n---\n\n# factory-tiktok-new\n");
  const snap = tmp("sf-snap-");
  const calls = [];
  const git = async (args, cwd) => {
    calls.push(args.join(" "));
    if (args[0] === "clone") cpSync(seed, args.at(-1), { recursive: true });
    if (args[0] === "add") cpSync(cwd, snap, { recursive: true });
    return args.slice(0, 2).join(" ") === "tag -l" ? "auto/v9.0.0\n" : "";  // another prefix's tag does not count
  };
  const r = await publishRepo(git, { owner: config.owner, ...releaseUnit(config, "tiktok"), branch: config.git.branch,
    skills: [{ slug: "factory-tiktok-new", dir: skill }], validator: join(ROOT, "tools/validate-skills.mjs"), node: process.execPath,
    user: "bot", email: "bot@example.com", dryRun: true });
  assert.deepEqual([r.repo, r.added, r.tag, r.pushed], ["dept-mkt-ecom", ["factory-tiktok-new"], "skills/v1.0.0", false]);
  assert.ok(calls.includes(`clone --quiet --branch main https://github.com/DElements-Lab/dept-mkt-ecom.git ${calls[0].split(" ").at(-1)}`));
  assert.ok(calls.includes("tag -l skills/v*") && !calls.some((c) => c.startsWith("push") || c.startsWith("commit")), "a dry run pushes nothing");
  assert.ok(existsSync(join(snap, "tiktok/skills/factory-tiktok-new/SKILL.md")) && !existsSync(join(snap, "skills")));
  assert.equal(readFileSync(join(snap, "assignments.conf"), "utf8"), "# header\nshopee system_coder\ntiktok main\n");
});
