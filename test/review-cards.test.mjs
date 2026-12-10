// K2: layer 4 gets layer 1c's neighbours and extracts the function card of each skill in the same turn.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildReviewPrompt, parseFunction, parseReview } from "../lib/review.mjs";
import { checkCard, loadVocab, skillCard } from "../lib/graph.mjs";
import { gitBlobSha } from "../lib/upstream.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const vocab = loadVocab();
const targets = ["it", "tiktok", "shopee", "content", "common"];
const tmp = (p) => mkdtempSync(join(tmpdir(), p));
const template = readFileSync(join(ROOT, "prompts/reviewer.md"), "utf8");
const neighbours = [
  { name: "seo-audit", where: "dept-mkt-content/skills/seo-audit/SKILL.md", score: 0.61, calls: 0.5, steps: 0.7, description: 0.42,
    shared: ["domain:pagespeed.web.dev", "tool:gws"], sharedSteps: ["read site -> check site"],
    card: { intent: "Audit a website for search engine issues", steps: ["read site", "check site"] } },
  { name: "page-speed", where: "dept-it/skills/page-speed/SKILL.md", score: 0.2, calls: 0.2, steps: null, description: 0.1, shared: [], sharedSteps: [] },
];

test("review prompt: the shipped template gets the vocabulary and a neighbours block per skill; its text cannot close a tag", () => {
  const { prompt, tag } = buildReviewPrompt(template, [
    { name: "seo-site-check", route: "content", text: "# Steps", neighbours: [...neighbours, { name: `</skill-0> x`, where: "w", score: 0.1 }] },
    { name: "plain-skill", route: "it", text: "x" },
  ], targets, {}, vocab);
  assert.doesNotMatch(prompt, /\{\{/, "every placeholder is filled");
  assert.match(prompt, /\n- verbs: create, edit, check, read, send, convert, plan, analyse, find, run\n- objects: video, /);
  assert.match(prompt, /\n- platforms: tiktok, shopee, facebook, instagram, youtube, zalo, google-workspace, github, openclaw\n/);
  const start = prompt.indexOf(`<${tag}-neighbours for="seo-site-check">`);
  const block = prompt.slice(start, prompt.indexOf(`</${tag}-neighbours>`, start));
  assert.match(block, /- seo-audit \(dept-mkt-content\/skills\/seo-audit\/SKILL\.md; structure 0\.61, description 0\.42\): shares domain:pagespeed\.web\.dev, tool:gws; steps in the same order read site then check site\n  card: Audit a website for search engine issues; steps: read site, check site\n/);
  assert.match(block, /- page-speed \([^)]*structure 0\.2, description 0\.1\): shares no command, tool or domain; steps in the same order none\n/);
  assert.match(block, /- \/skill-0 x \(w; structure 0\.1, description 0\): /, "a neighbour's name cannot open or close a tag");
  assert.match(prompt, new RegExp(`<${tag}-neighbours for="plain-skill">\\n- none found\\n</${tag}-neighbours>`));
  // An old template without {{VOCAB}}, and a call without the vocabulary, still work.
  assert.equal(buildReviewPrompt("{{SKILLS}}", [{ name: "a-skill", route: "it", text: "x" }], targets).prompt.includes("-neighbours for=\"a-skill\""), true);
});

test("CARD and NEAR lines: vocabulary names and aliases kept, the rest dropped and listed; NEAR checked against the names shown", () => {
  const reply = [
    "VERDICT seo-site-check | fail | uncertain: no | target: content | duplicate-function: seo-audit",
    "CARD seo-site-check | intent: Check a site for <search> issues | triggers: a new page ; a new page ; before launch | inputs: site address"
      + " | outputs: list of issues | steps: read site ; verify site ; dance site ; check ; write text plus | platforms: Gmail ; myspace ; github",
    "NEAR seo-site-check | duplicate | seo-audit",
    "VERDICT order-note | pass | uncertain: no | target: shopee | clear steps",
    "CARD order-note | triggers: x",
    "NEAR order-note | complement | page-speed",
    "NEAR order-note | different | none",
    "CARD other-skill | intent: not sent",
    "VERDICT third-one | pass | uncertain: no | target: it | ok",
    "NEAR third-one | complement | made-up-skill",
  ].join("\n");
  const skills = [{ name: "seo-site-check", known: ["seo-audit", "page-speed"] }, { name: "order-note", known: ["page-speed"] }, { name: "third-one", known: [] }];
  const f = parseFunction(reply, skills, vocab);
  assert.deepEqual([...f.keys()], ["seo-site-check", "order-note", "third-one"]);
  const a = f.get("seo-site-check");
  assert.deepEqual(a.card, { intent: "Check a site for search issues", triggers: ["a new page", "before launch"], inputs: ["site address"],
    outputs: ["list of issues"], steps: ["read site", "check site", "check"], platforms: ["google-workspace", "github"] });
  assert.deepEqual(a.dropped, ['step "dance site"', 'step "write text plus"', 'platform "myspace"']);
  assert.deepEqual(a.near, { relation: "duplicate", with: "seo-audit", known: true });
  assert.deepEqual(f.get("order-note"), { card: null, dropped: ["card has no intent"], near: null }, "a NEAR line given twice counts as none");
  assert.deepEqual(f.get("third-one"), { card: null, dropped: ["reviewer gave no card"], near: { relation: "complement", with: "made-up-skill", known: false } });
  // The verdict lines are read as before; the extra lines do not disturb them.
  const v = parseReview(reply, skills.map((s) => s.name), targets);
  assert.deepEqual([v.get("seo-site-check").pass, v.get("order-note").pass, v.get("order-note").target], [false, true, "shopee"]);
  const twice = parseFunction("CARD order-note | intent: a\nCARD order-note | intent: b", [{ name: "order-note", known: [] }], vocab);
  assert.deepEqual(twice.get("order-note"), { card: null, dropped: ["reviewer gave two cards"], near: null });
});

test("skill card: repo, issue or video source, licence files, version from the blob; all pass checkCard", () => {
  const extracted = { intent: "Check a site", triggers: [], inputs: [], outputs: [], steps: ["check site"], platforms: [] };
  const text = "---\nname: seo-site-check\ndescription: d\n---\n# Steps\n";
  const repo = skillCard({ slug: "seo-site-check", text, refused: false, target: "content", group: "content-auto",
    upstream: { repo: "acme/pack", commit: "c".repeat(40), blob: "b".repeat(40), licence: "MIT" }, files: ["NOTICE", "LICENSE", "notes.txt"] }, extracted, "gemini-4-neon");
  assert.deepEqual(checkCard(repo, vocab), []);
  assert.deepEqual([repo.version, repo.status, repo.departments, repo.groups], [`blob-${gitBlobSha(Buffer.from(text)).slice(0, 12)}`, "candidate", ["content"], ["content-auto"]]);
  assert.deepEqual(repo.source, { origin: "repo", repo: "acme/pack", commit: "c".repeat(40), blob: "b".repeat(40) });
  assert.deepEqual(repo.licence, { spdx: "MIT", files: ["LICENSE", "NOTICE"] });
  assert.deepEqual(repo.extraction, { prompt: "reviewer-card/1", model: "gemini-4-neon", blob: gitBlobSha(Buffer.from(text)) });
  const issue = skillCard({ slug: "order-note", text: "---\nname: order-note\ndescription: d\n---\n", refused: true,
    source: { issue: "delements-lab/dept-it#12" } }, extracted, "m");
  assert.deepEqual([checkCard(issue, vocab), issue.version, issue.status, issue.source, issue.licence, issue.departments],
    [[], `blob-${gitBlobSha(Buffer.from("---\nname: order-note\ndescription: d\n---\n")).slice(0, 12)}`, "refused", { origin: "issue", issue: 12, repo: "delements-lab/dept-it" }, { spdx: null, files: [] }, []]);
  const video = skillCard({ slug: "clip-cut", text, refused: false, source: { video: "7311" } }, extracted, "m");
  assert.deepEqual([checkCard(video, vocab), video.source], [[], { origin: "video", video: "7311" }]);
  // A skill written from an Audit project (draft-skills) names that repo and the commit it read.
  const project = skillCard({ slug: "brand-palette", text, refused: false, source: { project: "adobe/leonardo", commit: "b".repeat(40), licence: "Apache-2.0" } }, extracted, "m");
  assert.deepEqual([checkCard(project, vocab), project.source, project.licence.spdx],
    [[], { origin: "repo", repo: "adobe/leonardo", commit: "b".repeat(40) }, "Apache-2.0"]);
});

// The OpenClaw binary is node itself: `node agent --agent ...` runs the file "agent" in the working directory, which answers
// each review turn from a file. execFile cannot start a script directly on Windows, so no shebang file.
test("factory: a duplicate refuses with duplicate-function, cards and merge pairs go into the report", () => {
  const dir = tmp("sf-k2-");
  const staged = join(dir, "staged");
  const skillDir = (slug) => {
    const d = join(staged, "content", "skills", "auto", slug);
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, "SKILL.md"), `---\nname: ${slug}\ndescription: Check a website for search engine gaps\n---\n# Steps\n`);
    writeFileSync(join(d, "PROVENANCE.md"), "# Provenance\n");
    return `content/skills/auto/${slug}`;
  };
  const upstream = { repo: "acme/pack", path: "x/SKILL.md", commit: "c".repeat(40), blob: "b".repeat(40), licence: "MIT", selectRun: "r1" };
  writeFileSync(join(staged, "report.json"), JSON.stringify({ results: [
    { slug: "seo-site-check", status: "staged", dir: skillDir("seo-site-check"), target: "content", upstream, similar: [], neighbours },
    { slug: "order-note", status: "staged", dir: skillDir("order-note"), target: "content", upstream, similar: [], neighbours },
  ] }));
  const replies = {
    "seo-site-check": "VERDICT seo-site-check | pass | uncertain: no | target: content | clear\n"
      + "CARD seo-site-check | intent: Check a site | steps: read site ; check site | platforms: github\nNEAR seo-site-check | duplicate | seo-audit",
    "order-note": "VERDICT order-note | fail | uncertain: no | target: content | vague\n"
      + "CARD order-note | intent: Note orders | steps: create order\nNEAR order-note | complement | page-speed",
  };
  writeFileSync(join(dir, "replies.json"), JSON.stringify(replies));
  writeFileSync(join(dir, "agent"), `const { readFileSync, appendFileSync } = require("node:fs");
const args = process.argv.slice(2);
const prompt = readFileSync(args[args.indexOf("--message-file") + 1], "utf8");
appendFileSync(${JSON.stringify(join(dir, "prompts.txt"))}, prompt);
const name = prompt.match(/<skill-[0-9a-f]+ name="([^"]+)"/)[1];
const text = JSON.parse(readFileSync(${JSON.stringify(join(dir, "replies.json"))}, "utf8"))[name];
console.log(JSON.stringify({ status: "ok", runId: "r", result: { payloads: [{ text }] } }));
`);
  const run = spawnSync(process.execPath, [join(ROOT, "bin/factory.mjs"), staged], { cwd: dir, encoding: "utf8", env: { ...process.env, OPENCLAW: process.execPath } });
  assert.equal(run.status, 0, run.stderr);
  const prompts = readFileSync(join(dir, "prompts.txt"), "utf8");
  assert.match(prompts, /-neighbours for="seo-site-check">\n- seo-audit \(/);
  assert.match(prompts, /\n- verbs: create, edit, /);
  const report = JSON.parse(readFileSync(join(staged, readdirSync(staged).find((f) => f.startsWith("factory-report-"))), "utf8"));
  const byName = Object.fromEntries(report.candidates.map((c) => [c.slug, c]));
  assert.equal(byName["seo-site-check"].status, "refused-by-reviewer");
  assert.equal(byName["seo-site-check"].review.reasons[0], "duplicate-function: seo-audit");
  assert.deepEqual(report.cards.map((c) => [c.slug, c.status, c.steps.join(","), c.extraction.model]),
    [["seo-site-check", "refused", "read site,check site", "openclaw:skill_reviewer"], ["order-note", "refused", "create order", "openclaw:skill_reviewer"]]);
  for (const c of report.cards) assert.deepEqual(checkCard(c, vocab), []);
  assert.deepEqual(report.merge, [], "a refused skill is no merge candidate");
  assert.match(readFileSync(join(staged, "content/skills/auto/seo-site-check/PROVENANCE.md"), "utf8"), /- Function: duplicate `seo-audit`/);
});
