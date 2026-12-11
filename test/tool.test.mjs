// Loop T (lib/tool.mjs, bin/tool-ci.mjs): a staged tool checked without running it, then its tests and sample case, then
// released by hand into a dept-mkt-ecom-like repo on disk (programs path, companion skill, next skills/v tag).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkCard, loadVocab, toolReviewCard } from "../lib/graph.mjs";
import { checkManifest, checkTool, compareVersions, foreignImports, gnuOnly, releaseTool, REVIEW_MAX_CHARS, reviewTool, runTool, sandboxPrefix,
  toolNeighbours } from "../lib/tool.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(ROOT, "bin/tool-ci.mjs");
const LICENCES = ["MIT", "Apache-2.0"];
const NAME = "auto-word-count";
const sha = (text) => createHash("sha256").update(text).digest("hex");
const write = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

const PROGRAM = {
  "bin/count.mjs": 'import { readFileSync } from "node:fs";\nimport { words } from "./words.mjs";\nconsole.log(words(readFileSync(process.argv[2], "utf8")));\n',
  "bin/words.mjs": "export const words = (text) => text.split(/\\s+/).filter(Boolean).length;\n",
  "test/words.test.mjs": 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { words } from "../bin/words.mjs";\ntest("words", () => assert.equal(words(" a b\\nc "), 3));\n',
  "sample/in.txt": "one two three four\n",
  "sample/expected.txt": "4\n",
  "LICENSE": "MIT License\n\nCopyright (c) upstream\n",
};

/** tools/auto-word-count/ in a fresh folder; `change` edits the manifest, `files` adds or replaces program files after hashing. */
function staged({ change = (m) => m, files = {}, skill } = {}) {
  const base = mkdtempSync(join(tmpdir(), "sf-tool-"));
  const dir = join(base, "tools", NAME);
  const manifest = change({
    name: NAME, version: "1.0.0", entry: "bin/count.mjs", runtime: "node",
    files: Object.fromEntries(Object.entries(PROGRAM).map(([p, t]) => [p, sha(t)])),
    licence: "MIT", derived_from: { repo: "someone/wc", commit: "a".repeat(40) }, skill: NAME,
    tests: ["test/words.test.mjs"], sample: { args: ["sample/in.txt"], expect: "sample/expected.txt" },
  });
  for (const [p, t] of Object.entries({ ...PROGRAM, ...files })) write(join(dir, "program", p), t);
  write(join(dir, "program/TOOL.json"), JSON.stringify(manifest, null, 2));
  write(join(dir, "skill/SKILL.md"), skill ?? `---\nname: ${NAME}\ndescription: "Count the words of a text file."\n---\n\n# Word count\n\nRun \`node ~/dept-programs/<repo>/<platform>/${NAME}/bin/count.mjs <file>\`.\n`);
  return { base, dir, tools: join(base, "tools") };
}

const cli = (args) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });

test("a staged tool that keeps every rule passes layers 1 and 3", () => {
  const { dir } = staged();
  const r = checkTool(dir, { licences: LICENCES });
  assert.deepEqual(r.errors, []);
  assert.equal(r.manifest.name, NAME);
  assert.match(r.manifestSha256, /^[0-9a-f]{64}$/);
});

test("TOOL.json: name, version, runtime, licence, upstream notice, companion name, tests and sample are all required", () => {
  const ok = JSON.parse(readFileSync(join(staged().dir, "program/TOOL.json"), "utf8"));
  const errs = (m) => checkManifest(m, { licences: LICENCES });
  assert.deepEqual(errs(ok), []);
  assert.match(errs({ ...ok, name: "word-count" }).join("\n"), /name: auto-/);
  assert.match(errs({ ...ok, version: "1.0" }).join("\n"), /version: X\.Y\.Z/);
  assert.match(errs({ ...ok, runtime: "python" }).join("\n"), /runtime: node or bash/);
  assert.match(errs({ ...ok, licence: "GPL-3.0" }).join("\n"), /licence: one of MIT, Apache-2.0/);
  const noNotice = { ...ok, files: Object.fromEntries(Object.entries(ok.files).filter(([p]) => p !== "LICENSE")) };
  assert.match(errs(noNotice).join("\n"), /upstream LICENSE or NOTICE/);
  // A tool written for a "Tool mới" issue has no upstream; it names the issue instead, so its card has a source.
  assert.deepEqual(errs({ ...noNotice, derived_from: null, issue: 12 }), []);
  assert.deepEqual(errs({ ...noNotice, derived_from: null }), ["derived_from or issue: where the tool comes from"]);
  assert.match(errs({ ...ok, issue: 0 }).join("\n"), /issue: the request's issue number/);
  assert.match(errs({ ...ok, derived_from: { repo: "someone/wc", commit: "main" } }).join("\n"), /derived_from: null, or/);
  assert.match(errs({ ...ok, skill: "word-count" }).join("\n"), /named like the tool/);
  assert.match(errs({ ...ok, tests: [] }).join("\n"), /tests: one or more/);
  assert.match(errs({ ...ok, sample: { args: ["x"], expect: "nope.txt" } }).join("\n"), /sample:/);
  assert.match(errs({ ...ok, files: { ...ok.files, "../up.mjs": "0".repeat(64) } }).join("\n"), /bad path/);
  assert.match(errs({ ...ok, install: "npm i" }).join("\n"), /unknown key "install"/);
});

test("layer 3: a changed byte, an unlisted file, a binary file and a missing file are refused", () => {
  const changed = staged({ files: { "bin/words.mjs": "export const words = () => 0;\n" } });
  assert.match(checkTool(changed.dir, { licences: LICENCES }).errors.join("\n"), /bin\/words\.mjs: sha256 differs/);
  const extra = staged({ files: { "bin/extra.sh": "echo hi\n" } });
  assert.match(checkTool(extra.dir, { licences: LICENCES }).errors.join("\n"), /program\/bin\/extra\.sh: not listed/);
  const bin = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 1]);
  const binary = staged({ change: (m) => ({ ...m, files: { ...m.files, "bin/x.dat": sha(bin) } }), files: { "bin/x.dat": bin } });
  assert.match(checkTool(binary.dir, { licences: LICENCES }).errors.join("\n"), /bin\/x\.dat: not UTF-8 text/);
  const missing = staged({ change: (m) => ({ ...m, files: { ...m.files, "bin/gone.mjs": "0".repeat(64) } }) });
  assert.match(checkTool(missing.dir, { licences: LICENCES }).errors.join("\n"), /bin\/gone\.mjs: listed but missing/);
});

test("a Node file may import built-ins and listed files only; bash may not use GNU-only forms", () => {
  const listed = new Set(["bin/a.mjs", "lib/b.mjs"]);
  const text = 'import fs from "node:fs";\nimport path from "path";\nimport { b } from "../lib/b.mjs";\nimport _ from "lodash";\nconst c = require("./c.js");\nawait import("left-pad");\n';
  assert.deepEqual(foreignImports(text, "bin/a.mjs", listed), [
    'bin/a.mjs: imports "lodash", not a Node built-in (dependencies are vendored as listed files)',
    'bin/a.mjs: imports "./c.js", not a file in TOOL.json',
    'bin/a.mjs: imports "left-pad", not a Node built-in (dependencies are vendored as listed files)',
  ]);
  const sh = "#!/bin/bash\n# sed -i is GNU only\nsed -e 's/a/b/' in > out && mv out in\nsed -i '' 's/a/b/' f\ndate -d yesterday\ndate +%s\ngrep -E x f\nfind . -printf '%p'\n";
  assert.deepEqual(gnuOnly(sh, "run.sh"), ["run.sh: sed -i (write to a temp file, then mv) works only with GNU tools", "run.sh: date -d works only with GNU tools", "run.sh: find -printf works only with GNU tools"]);
  const foreign = staged({ files: { "bin/words.mjs": 'import x from "lodash";\nexport const words = x;\n' },
    change: (m) => ({ ...m, files: { ...m.files, "bin/words.mjs": sha('import x from "lodash";\nexport const words = x;\n') } }) });
  assert.match(checkTool(foreign.dir, { licences: LICENCES }).errors.join("\n"), /imports "lodash"/);
});

test("the companion skill must be named like the tool and name the file to run", () => {
  const unnamed = staged({ skill: `---\nname: ${NAME}\ndescription: "Count words."\n---\n\n# Word count\n\nRun the counter.\n` });
  assert.match(checkTool(unnamed.dir, { licences: LICENCES }).errors.join("\n"), /never names auto-word-count\/bin\/count\.mjs/);
  const other = staged({ skill: `---\nname: word-count\ndescription: "Count words."\n---\n\n${NAME}/bin/count.mjs\n` });
  assert.match(checkTool(other.dir, { licences: LICENCES }).errors.join("\n"), /skill\/SKILL\.md: name is not auto-word-count/);
});

test("sandbox: the network is cut by unshare -n as root, else unshare -rn as the account; neither means nothing runs", () => {
  const user = { asUser: "node", home: "/tmp/h", noNet: true };
  const tried = [];
  const none = sandboxPrefix(user, (argv) => tried.push(argv.join(" ")) && false);
  assert.equal(none.prefix, null);
  assert.match(none.note, /cannot cut the network/);
  assert.equal(tried.length, 2);
  assert.match(tried[0], /^unshare -n setpriv --reuid=node .* env -i .* HOME=\/tmp\/h LANG=C\.UTF-8 true$/);
  assert.match(tried[1], /^setpriv --reuid=node .* LANG=C\.UTF-8 unshare -rn true$/);
  assert.deepEqual(sandboxPrefix(user, (argv) => argv[0] === "unshare").prefix.slice(0, 3), ["unshare", "-n", "setpriv"]);
  const userNs = sandboxPrefix(user, (argv) => argv[0] === "setpriv");
  assert.deepEqual([userNs.isolated, userNs.prefix.slice(-2)], [true, ["unshare", "-rn"]]);
  assert.deepEqual(sandboxPrefix({ noNet: false }, () => assert.fail("no probe without --no-net")), { prefix: [], isolated: false, note: "network not cut (--no-net not given)" });
});

test("tests and sample case: a failing test or an output that differs fails the run", async () => {
  const good = staged();
  const r = await runTool(good.dir, checkTool(good.dir, { licences: LICENCES }).manifest, []);
  assert.deepEqual(r, { tests: [{ run: "--test test/words.test.mjs", ok: true }], sample: { ok: true } });
  const wrong = staged({ files: { "sample/expected.txt": "5\n" }, change: (m) => ({ ...m, files: { ...m.files, "sample/expected.txt": sha("5\n") } }) });
  const w = await runTool(wrong.dir, checkTool(wrong.dir, { licences: LICENCES }).manifest, []);
  assert.deepEqual(w.sample, { ok: false, error: "output differs from sample/expected.txt (2 vs 2 characters)" });
  const failing = 'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("no", () => assert.equal(1, 2));\n';
  const red = staged({ files: { "test/words.test.mjs": failing }, change: (m) => ({ ...m, files: { ...m.files, "test/words.test.mjs": sha(failing) } }) });
  const f = await runTool(red.dir, checkTool(red.dir, { licences: LICENCES }).manifest, []);
  assert.equal(f.tests[0].ok, false);
  assert.match(f.tests[0].error, /^exit 1/);
});

test("CLI check: a report release can trust; with --no-net it runs only where the network can be cut", (t) => {
  const { base, tools } = staged();
  const report = join(base, "report.json");
  const open = cli(["check", "--tool", NAME, "--tools-dir", tools, "--report", report]);
  assert.equal(open.status, 0, open.stdout + open.stderr);
  assert.match(open.stdout, /test --test test\/words\.test\.mjs: ok\nsample: ok\nPASSED/);
  const r = JSON.parse(readFileSync(report, "utf8"));
  assert.deepEqual([r.tool, r.version, r.passed, r.isolated, r.errors], [NAME, "1.0.0", true, false, []]);
  // Where no namespace can be made (Windows, a locked-down container) nothing runs and the check fails; where one can, it
  // passes with isolated true. Either way this says which, so a CI log records what that host allows.
  const cut = cli(["check", "--tool", NAME, "--tools-dir", tools, "--no-net", "--report", report]);
  const c = JSON.parse(readFileSync(report, "utf8"));
  t.diagnostic(`--no-net here: ${c.network}`);
  if (c.isolated) assert.deepEqual([cut.status, c.passed], [0, true]);
  else assert.deepEqual([cut.status, c.passed, c.tests, c.errors], [1, false, [], [c.network]]);
  assert.equal(cli(["check", "--tool", "../x", "--tools-dir", tools]).status, 2);
  assert.equal(cli(["check", "--tool", NAME, "--as-user", "node", "--tools-dir", tools]).status, 2);
});

test("CLI release refuses a report that was not isolated, failed, or checked another TOOL.json", () => {
  const { base, tools, dir } = staged();
  const report = join(base, "report.json");
  const shaNow = checkTool(dir, { licences: LICENCES }).manifestSha256;
  const args = ["release", "--tool", NAME, "--tools-dir", tools, "--report", report, "--target", "tiktok", "--platform", "tiktok"];
  writeFileSync(report, JSON.stringify({ tool: NAME, passed: true, isolated: false, manifestSha256: shaNow }));
  const r = cli(args);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /refused: the tests did not run with the network cut/);
  writeFileSync(report, JSON.stringify({ tool: NAME, passed: false, isolated: true, manifestSha256: "0".repeat(64) }));
  assert.match(cli(args).stderr, /refused: the check did not pass\nrefused: TOOL\.json changed since the check/);
  assert.equal(cli([...args.slice(0, -4), "--target", "nowhere", "--platform", "tiktok"]).status, 2);
});

test("release: programs path replaced whole, companion skill in the platform's skills/, next skills/v tag; no downgrade", async () => {
  const base = mkdtempSync(join(tmpdir(), "sf-tool-remote-"));
  const bare = join(base, "origin.git");
  const work = join(base, "work");
  const sh = (args, cwd) => execFileSync("git", ["-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8" });
  sh(["init", "--quiet", "--bare", "--initial-branch=main", bare]);
  sh(["init", "--quiet", "--initial-branch=main", work]);
  write(join(work, "tiktok/skills/live-script/SKILL.md"), '---\nname: live-script\ndescription: "Live scripts."\n---\n\n# Live\n');
  write(join(work, `tiktok/programs/${NAME}/TOOL.json`), JSON.stringify({ name: NAME, version: "0.9.0" }));
  write(join(work, `tiktok/programs/${NAME}/old-data.txt`), "left by an old version\n");
  write(join(work, "assignments.conf"), "tiktok main\n");
  sh(["add", "-A"], work);
  sh(["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "--quiet", "-m", "one"], work);
  sh(["tag", "skills/v1.0.4"], work);
  sh(["push", "--quiet", "--tags", bare, "main"], work);
  const git = async (args, cwd) => sh(args.map((a) => (a.startsWith("https://github.com/") ? bare : a)), cwd);
  const { dir } = staged();
  const manifest = checkTool(dir, { licences: LICENCES }).manifest;
  const p = { owner: "acme", repo: "dept-mkt-ecom", branch: "main", platform: "tiktok", path: "tiktok/skills", group: "tiktok", agent: "main", tagPrefix: "skills/v",
    dir, manifest, validator: join(ROOT, "tools/validate-skills.mjs"), node: process.execPath, user: "bot", email: "bot@example.com", dryRun: true };
  const dry = await releaseTool(git, p);
  assert.deepEqual([dry.tag, dry.previous, dry.pushed, dry.path, dry.skill], ["skills/v1.0.5", "0.9.0", false, `tiktok/programs/${NAME}`, `tiktok/skills/${NAME}`]);
  assert.equal(sh(["tag", "-l"], bare).trim(), "skills/v1.0.4");
  const out = await releaseTool(git, { ...p, dryRun: false });
  assert.deepEqual([out.tag, out.pushed], ["skills/v1.0.5", true]);
  const files = sh(["ls-tree", "-r", "--name-only", "skills/v1.0.5"], bare).trim().split("\n");
  assert.ok(files.includes(`tiktok/programs/${NAME}/bin/count.mjs`) && files.includes(`tiktok/skills/${NAME}/SKILL.md`));
  assert.ok(!files.includes(`tiktok/programs/${NAME}/old-data.txt`), "the old program folder is replaced whole");
  assert.match(sh(["show", "main:assignments.conf"], bare), /^tiktok main$/m);
  assert.match(sh(["log", "-1", "--format=%s", "main"], bare), /^feat\(programs\): update auto-word-count 1\.0\.0 \(skill-factory\)/);
  await assert.rejects(releaseTool(git, p), /version 1\.0\.0 is not above 1\.0\.0 in dept-mkt-ecom/);
  await assert.rejects(releaseTool(git, { ...p, platform: "skills" }), /bad platform folder/);
  assert.ok(compareVersions("1.10.0", "1.9.9") > 0 && compareVersions("2.0.0", "10.0.0") < 0);
});

const FACTORY = JSON.parse(readFileSync(join(ROOT, "config/factory.json"), "utf8"));
const TEMPLATE = readFileSync(join(ROOT, "prompts/tool-reviewer.md"), "utf8");

/** A staged neighbour: only what toolNeighbours reads (TOOL.json present, companion description). */
const neighbour = (tools, name, description) => {
  write(join(tools, name, "program/TOOL.json"), "{}");
  write(join(tools, name, "skill/SKILL.md"), `---\nname: ${name}\ndescription: "${description}"\n---\n`);
};

test("layer 4: every file of the tool between per-run tags, its three closest staged tools, one verdict for the chosen target", async () => {
  const { dir, tools } = staged();
  neighbour(tools, "auto-char-count", "Count the characters of a text file.");
  neighbour(tools, "auto-line-count", "Count the lines of a text file.");
  neighbour(tools, "auto-word-freq", "List the most frequent words of a text file.");
  neighbour(tools, "auto-png-resize", "Resize a PNG image to a given width.");
  write(join(tools, "not-a-tool/program/TOOL.json"), "{}");
  const near = toolNeighbours(tools, NAME);
  assert.equal(near.length, 3);
  assert.ok(!near.some((x) => x.name === "auto-png-resize") && near.every((x) => x.score > 0 && x.where === `tools/${x.name}`));

  const manifest = checkTool(dir, { licences: LICENCES }).manifest;
  const prompts = [];
  const turn = (reply) => async (prompt) => {
    prompts.push(prompt);
    return reply;
  };
  const args = { dir, manifest, toolsDir: tools, target: "tiktok", targets: Object.keys(FACTORY.targets), departments: FACTORY.departments, template: TEMPLATE };
  const ok = await reviewTool(args, turn(`VERDICT ${NAME} | pass | uncertain: no | target: tiktok | reads only its argument`));
  assert.deepEqual([ok.pass, ok.reviewerTarget, ok.reasons, ok.missing], [true, "tiktok", ["reads only its argument"], undefined]);
  const p = prompts[0];
  const tag = p.match(/<(tool-[0-9a-f]{12}) name="auto-word-count">/)?.[1];
  assert.ok(tag, "the tool sits in a tag with a per-run name");
  for (const f of ["program/TOOL.json", "program/bin/count.mjs", "program/test/words.test.mjs", "program/LICENSE", "skill/SKILL.md"]) {
    assert.ok(p.includes(`[file ${f}]`), f);
  }
  assert.match(p, new RegExp(`<${tag}-neighbours for="${NAME}">\\n- auto-(char|line)-count `));
  assert.ok(!p.includes("{{") && p.includes(`</${tag}>`) && p.includes(`</${tag}-neighbours>`), "every placeholder filled");

  const other = await reviewTool(args, turn(`VERDICT ${NAME} | pass | uncertain: no | target: content | for the content team`));
  assert.deepEqual([other.pass, other.reviewerTarget], [false, "content"]);
  assert.match(other.reasons[0], /routes it to content, not tiktok/);
  assert.equal((await reviewTool(args, turn(`VERDICT ${NAME} | pass | uncertain: yes | target: tiktok | not sure`))).pass, false);
  const none = await reviewTool(args, turn("Looks fine to me."));
  assert.deepEqual([none.pass, none.missing], [false, true]);
});

test("layer 4 (K2): the same turn gives the tool's card; a duplicate of a neighbour is refused with duplicate-function", async () => {
  const { dir, tools } = staged();
  neighbour(tools, "auto-char-count", "Count the characters of a text file.");
  const manifest = checkTool(dir, { licences: LICENCES }).manifest;
  const vocab = loadVocab();
  let prompt = "";
  const turn = (reply) => async (p) => {
    prompt = p;
    return reply;
  };
  const args = { dir, manifest, toolsDir: tools, target: "tiktok", targets: Object.keys(FACTORY.targets), departments: FACTORY.departments,
    template: TEMPLATE, vocab };
  const verdict = `VERDICT ${NAME} | pass | uncertain: no | target: tiktok | reads only its argument`;
  const card = `CARD ${NAME} | intent: Count the words of a text file | inputs: text file | outputs: word count | steps: read document ; analyse text ; dance`;
  const ok = await reviewTool(args, turn(`${verdict}\n${card}\nNEAR ${NAME} | different | auto-char-count`));
  assert.match(prompt, /\n- verbs: create, edit, check, read, send, convert, plan, analyse, find, run\n/);
  assert.ok(!prompt.includes("{{"), "every placeholder filled");
  assert.deepEqual([ok.pass, ok.near, ok.dropped], [true, { relation: "different", with: "auto-char-count", known: true }, ['step "dance"']]);
  const made = toolReviewCard({ where: `tools/${NAME}/program/TOOL.json`, blob: "a".repeat(40), manifest }, "", ok.card, "gemini-4-neon", vocab);
  assert.deepEqual(checkCard(made, vocab), []);
  assert.deepEqual([made.kind, made.status, made.intent, made.steps, made.extraction],
    ["tool", "candidate", "Count the words of a text file", ["read document", "analyse text"],
      { prompt: "tool-reviewer-card/1", model: "gemini-4-neon", blob: "a".repeat(40) }]);

  const dup = await reviewTool(args, turn(`${verdict}\n${card}\nNEAR ${NAME} | duplicate | auto-char-count`));
  assert.deepEqual([dup.pass, dup.reasons[0]], [false, "duplicate-function: auto-char-count"]);
  // Without the vocabulary (an older caller) no card is read and the verdict alone decides.
  const old = await reviewTool({ ...args, vocab: null }, turn(`${verdict}\nNEAR ${NAME} | duplicate | auto-char-count`));
  assert.deepEqual([old.pass, old.card, old.near], [true, null, null]);
});

test("layer 4 refuses a tool too large for one turn without asking the model", async () => {
  const big = `export const pad = "${"x".repeat(REVIEW_MAX_CHARS)}";\n`;
  const { dir, tools } = staged({ change: (m) => ({ ...m, files: { ...m.files, "bin/pad.mjs": sha(big) } }), files: { "bin/pad.mjs": big } });
  const manifest = JSON.parse(readFileSync(join(dir, "program/TOOL.json"), "utf8"));
  const r = await reviewTool({ dir, manifest, toolsDir: tools, target: "tiktok", targets: ["tiktok"], departments: {}, template: TEMPLATE },
    async () => assert.fail("the model must not be asked"));
  assert.equal(r.pass, false);
  assert.match(r.reasons[0], /too large for one review turn/);
});

test("CLI review refuses before any model call unless the check passed with the network cut; release needs a passing review", () => {
  const { base, tools, dir } = staged();
  const report = join(base, "report.json");
  const review = join(base, "review.json");
  const shaNow = checkTool(dir, { licences: LICENCES }).manifestSha256;
  const rv = ["review", "--tool", NAME, "--tools-dir", tools, "--report", report, "--target", "tiktok", "--out", review];
  writeFileSync(report, JSON.stringify({ tool: NAME, passed: true, isolated: false, manifestSha256: shaNow }));
  const open = cli(rv);
  assert.equal(open.status, 1);
  assert.match(open.stderr, /refused: the tests did not run with the network cut/);
  // A good report and no model key (a config that names an unset variable and no key file): it stops there and writes nothing.
  writeFileSync(report, JSON.stringify({ tool: NAME, passed: true, isolated: true, manifestSha256: shaNow }));
  const { keyFile: _keyFile, ...models } = FACTORY.models;
  const config = join(base, "factory.json");
  writeFileSync(config, JSON.stringify({ ...FACTORY, models: { ...models, keyEnv: "SF_TEST_UNSET_MODEL_KEY" } }));
  const noKey = cli([...rv, "--config", config]);
  assert.equal(noKey.status, 1);
  assert.match(noKey.stderr, /model key: set \$SF_TEST_UNSET_MODEL_KEY/);
  assert.ok(!existsSync(review));
  assert.equal(cli(rv.slice(0, -2)).status, 2);

  const rel = ["release", "--tool", NAME, "--tools-dir", tools, "--report", report, "--target", "tiktok", "--platform", "tiktok"];
  assert.match(cli(rel).stderr, /refused: no review: run tool-ci\.mjs review first/);
  writeFileSync(review, JSON.stringify({ tool: NAME, pass: false, target: "content", manifestSha256: "0".repeat(64) }));
  const bad = cli([...rel, "--review", review]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /refused: the reviewer did not pass it\nrefused: the review was for target content\nrefused: TOOL\.json changed since the review/);
});
