// sf_evolve V1 (lib/evolve.mjs, bin/evolve.mjs), without a network: GitHub is a fake fetch. Refresh jobs from upstream
// blob changes, what is skipped or reported, the weekly cap across kinds, and --mode publish refused.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { capWeek, doneThisWeek, improveInputs, isoWeek, loadEvolveConfig, mergeInputs, publishedSkills, refreshJobs, upstreamKey,
  upstreamRefs } from "../lib/evolve.mjs";
import { run } from "../bin/evolve.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FACTORY = JSON.parse(readFileSync(join(ROOT, "config/factory.json"), "utf8"));
const TARGETS = Object.values(FACTORY.targets);
const [A, B, C, D, E] = ["a", "b", "c", "d", "e"].map((x) => x.repeat(40));
const COMMIT = "1".repeat(40);
const TREE = "2".repeat(40);
const NOW = Date.parse("2026-12-10T08:00:00Z"); // a Thursday, ISO week 2026-W50
const TOKEN = "ghs_FakeReadToken0123456789abcdef";

const released = (name, target, from) => ({ kind: "outcome", date: "2026-12-01", run: "r", ...from, name, status: "released", result: "released", target });
const PUBLISHED = [
  { date: "2026-12-01", slug: "changed-skill", repo: "skill-factory", tag: "auto/v1.0.1" },
  { date: "2026-12-01", slug: "same-skill", repo: "dept-mkt-ecom", tag: "skills/v1.0.4" },
  { date: "2026-12-02", slug: "gone-skill", repo: "skill-factory", tag: "auto/v1.0.2" },
  { date: "2026-12-02", slug: "hand-skill", repo: "skill-factory", tag: "auto/v1.0.2" },
  { date: "2026-12-03", slug: "video-skill", repo: "dept-mkt-social", tag: "skills/v1.0.1" },
  { date: "2026-12-03", slug: "stranger", repo: "dept-unknown", tag: "skills/v9.0.0" },
];
const STATE = [
  { kind: "candidate", status: "selected", date: "2026-11-30", run: "r", repo: "acme/skills", path: "changed/SKILL.md", blob: A, name: "changed-skill" },
  released("changed-skill", "skill-factory", { repo: "Acme/Skills", path: "changed/SKILL.md", blob: A }),
  released("same-skill", "dept-mkt-ecom", { repo: "acme/skills", path: "same/SKILL.md", blob: B }),
  released("gone-skill", "skill-factory", { repo: "acme/skills", path: "old/SKILL.md", blob: C }),
  released("video-skill", "dept-mkt-social", { video: "1234567890" }),
  released("stranger", "dept-unknown", { repo: "acme/skills", path: "x/SKILL.md", blob: D }),
];

test("refresh: a changed blob is a job, the same blob none, a file gone upstream is reported, others are skipped", () => {
  const published = publishedSkills(PUBLISHED, STATE, { targets: TARGETS });
  assert.deepEqual(upstreamRefs(published).map((r) => r.path).sort(), ["changed/SKILL.md", "old/SKILL.md", "same/SKILL.md"]);
  const upstream = new Map([
    [upstreamKey("acme/skills", "changed/SKILL.md"), { blob: E, commit: COMMIT }],
    [upstreamKey("acme/skills", "same/SKILL.md"), { blob: B, commit: COMMIT }],
    [upstreamKey("acme/skills", "old/SKILL.md"), { gone: "no old/SKILL.md on branch main" }],
  ]);
  const r = refreshJobs(published, upstream);
  assert.deepEqual(r.jobs, [{ kind: "refresh", slug: "changed-skill", target: "skill-factory", repo: "acme/skills", path: "changed/SKILL.md", from: A, to: E, commit: COMMIT }]);
  assert.deepEqual(r.unchanged, [{ slug: "same-skill", target: "dept-mkt-ecom" }]);
  assert.deepEqual(r.gone.map((g) => [g.slug, g.why]), [["gone-skill", "no old/SKILL.md on branch main"]]);
  assert.deepEqual(r.skipped.map((s) => [s.slug, s.reason]), [
    ["hand-skill", "origin manual: no upstream file to follow"],
    ["video-skill", "origin video: no upstream file to follow"],
    ["stranger", "not a factory record"],
  ]);
  // An upstream that could not be read is neither a job nor gone.
  const broken = refreshJobs(published, new Map([[upstreamKey("acme/skills", "changed/SKILL.md"), { error: "HTTP 502" }]]));
  assert.equal(broken.jobs.length + broken.gone.length, 0);
  assert.match(broken.skipped.find((s) => s.slug === "changed-skill").reason, /upstream unreadable: HTTP 502/);
});

test("weekly cap: ISO weeks, changes already released this week count across kinds", () => {
  assert.equal(isoWeek("2026-12-10"), "2026-W50");
  assert.equal(isoWeek("2021-01-03"), "2020-W53");
  assert.equal(isoWeek("2024-12-30"), "2025-W01");
  assert.equal(isoWeek("not a date"), null);
  const log = [
    { date: "2026-12-07", kind: "refresh", slug: "x", result: "released" },
    { date: "2026-12-09", kind: "merge", slug: "y", result: "released" },
    { date: "2026-12-06", kind: "refresh", slug: "z", result: "released" }, // the week before
    { date: "2026-12-08", kind: "improve", slug: "w", result: "refused" },
  ];
  const already = doneThisWeek(log, "2026-W50");
  assert.equal(already, 2);
  const jobs = [{ kind: "refresh", slug: "a" }, { kind: "merge", slug: "b" }, { kind: "improve", slug: "c" }];
  assert.deepEqual(capWeek(jobs, { maxChangesPerWeek: 3, already }), { kept: [jobs[0]], over: [jobs[1], jobs[2]] });
  assert.deepEqual(capWeek(jobs, { maxChangesPerWeek: 3, already: 5 }).kept, []);
  assert.equal(capWeek(jobs, { maxChangesPerWeek: 3 }).kept.length, 3);
});

test("config: the evolve block of config/factory.json passes; a bad one stops at the edge", () => {
  assert.deepEqual(loadEvolveConfig(FACTORY.evolve), { maxChangesPerWeek: 3, maxDiffRatio: 0.5, winMargin: 0.05, kinds: ["refresh", "improve", "merge"], tokenEnv: "SF_GITHUB_READ_TOKEN" });
  const ok = FACTORY.evolve;
  for (const [bad, re] of [[undefined, /evolve\.\{/], [{ ...ok, maxChangesPerWeek: 3.5 }, /maxChangesPerWeek/], [{ ...ok, maxDiffRatio: 0 }, /maxDiffRatio/],
    [{ ...ok, maxDiffRatio: "0.5" }, /maxDiffRatio/], [{ ...ok, kinds: ["refresh", "rewrite"] }, /kinds/], [{ ...ok, kinds: [] }, /kinds/],
    [{ ...ok, kinds: ["refresh", "refresh"] }, /kinds/], [{ ...ok, tokenEnv: "lower-case" }, /tokenEnv/]]) {
    assert.throws(() => loadEvolveConfig(bad), re);
  }
});

test("improve and merge: inputs listed only, plain fields, marked when in scope", () => {
  const slugs = new Set(["tiktok-caption", "a-skill"]);
  const draft = { intake: { improve: [{ issue: "delements-lab/dept-mkt-ecom#2", slug: "tiktok-caption", title: "make it shorter" },
    { issue: "delements-lab/dept-mkt-ecom#3", slug: "unknown-skill" }, { issue: "bad issue", slug: "tiktok-caption" }] } };
  assert.deepEqual(improveInputs(draft, slugs), [{ issue: "delements-lab/dept-mkt-ecom#2", slug: "tiktok-caption", published: true },
    { issue: "delements-lab/dept-mkt-ecom#3", slug: "unknown-skill", published: false }]);
  assert.deepEqual(improveInputs(null, slugs), []);
  assert.deepEqual(mergeInputs({ merge: [{ skill: "a-skill", with: "tiktok-caption", where: "x" }, { skill: "a-skill", with: "../x" }] }, slugs),
    [{ skill: "a-skill", with: "tiktok-caption", published: true }]);
});

/** Fake GitHub REST API: repositories by "owner/repo" with their tree; anything else answers 404. */
function fakeGithub(repos) {
  const calls = [];
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? "GET", auth: init.headers?.authorization ?? null });
    const path = new URL(url).pathname;
    const m = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(path);
    const r = m && repos[`${m[1]}/${m[2]}`.toLowerCase()];
    if (!r) return json(404, { message: "Not Found" });
    if (r.status) return json(r.status, { message: "Server Error" });
    if (!m[3]) return json(200, { full_name: `${m[1]}/${m[2]}`, default_branch: "main", license: { spdx_id: "MIT" }, pushed_at: "2026-12-01T00:00:00Z", stargazers_count: 5 });
    if (m[3] === "/branches/main") return json(200, { commit: { sha: COMMIT, commit: { tree: { sha: TREE } } } });
    if (m[3] === `/git/trees/${TREE}`) return json(200, { tree: r.tree.map((e) => ({ ...e, type: "blob", mode: "100644", size: 10 })) });
    return json(404, { message: "Not Found" });
  };
  return { fetch, calls };
}

function setup({ maxChangesPerWeek = 3, published = PUBLISHED, state = STATE } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "sf-evolve-"));
  const config = join(dir, "factory.json");
  writeFileSync(config, JSON.stringify({ ...FACTORY, pauseFile: join(dir, "NO-PAUSE"), evolve: { ...FACTORY.evolve, maxChangesPerWeek } }));
  const files = { dir, config, published: join(dir, "published.jsonl"), state: join(dir, "sources.jsonl"), out: join(dir, "out") };
  if (published) writeFileSync(files.published, `${published.map((l) => JSON.stringify(l)).join("\n")}\n`);
  if (state) writeFileSync(files.state, `${state.map((l) => JSON.stringify(l)).join("\n")}\n`);
  return files;
}

const go = async (args, { fetch, env = {} } = {}) => {
  const lines = [];
  const code = await run({ argv: args, env, fetch: fetch ?? (async () => assert.fail("no request expected")), log: (l) => lines.push(l), error: (l) => lines.push(l), now: NOW });
  return { code, out: lines.join("\n") };
};

test("bin: a dry run reads GitHub only, writes evolve-report.json and caps the week across kinds", async () => {
  const f = setup({ maxChangesPerWeek: 3 });
  writeFileSync(f.published, [...PUBLISHED, { date: "2026-12-04", slug: "second-changed", repo: "skill-factory", tag: "auto/v1.0.3" },
    { date: "2026-12-04", slug: "lost-repo", repo: "skill-factory", tag: "auto/v1.0.3" }].map((l) => JSON.stringify(l)).join("\n"));
  writeFileSync(f.state, [...STATE, released("second-changed", "skill-factory", { repo: "acme/skills", path: "second/SKILL.md", blob: B }),
    released("lost-repo", "skill-factory", { repo: "gone/pack", path: "p/SKILL.md", blob: C })].map((l) => JSON.stringify(l)).join("\n"));
  const log = join(f.dir, "evolve-log.jsonl");
  writeFileSync(log, `${JSON.stringify({ date: "2026-12-08", kind: "refresh", slug: "x", result: "released" })}\n${JSON.stringify({ date: "2026-12-09", kind: "merge", slug: "y", result: "released" })}\n`);
  const draftReport = join(f.dir, "draft-report.json");
  writeFileSync(draftReport, JSON.stringify({ intake: { improve: [{ issue: "delements-lab/dept-mkt-ecom#2", slug: "same-skill" }] } }));
  const gh = fakeGithub({ "acme/skills": { tree: [{ path: "changed/SKILL.md", sha: E }, { path: "same/SKILL.md", sha: B }, { path: "second/SKILL.md", sha: D }, { path: "README.md", sha: A }] } });
  const { code, out } = await go(["--published", f.published, "--state", f.state, "--config", f.config, "--out", f.out, "--log", log,
    "--draft-report", draftReport], { fetch: gh.fetch, env: { SF_GITHUB_READ_TOKEN: TOKEN } });
  assert.equal(code, 0, out);
  const report = JSON.parse(readFileSync(join(f.out, "evolve-report.json"), "utf8"));
  assert.equal(report.mode, "dry");
  assert.equal(report.week, "2026-W50");
  assert.deepEqual(report.limits, { maxChangesPerWeek: 3, maxDiffRatio: 0.5, doneThisWeek: 2 });
  assert.deepEqual(report.jobs.map((j) => [j.slug, j.from, j.to]), [["changed-skill", A, E]]);
  assert.deepEqual(report.overCap.map((j) => j.slug), ["second-changed"]);
  assert.deepEqual(report.gone.map((g) => [g.slug, g.why]), [["gone-skill", "no old/SKILL.md on branch main"], ["lost-repo", "repository not found"]]);
  assert.deepEqual(report.kinds.refresh, { found: 2, kept: 1, over: 1, unchanged: 1, gone: 2, skipped: 3 });
  assert.deepEqual(report.pending.improve, [{ issue: "delements-lab/dept-mkt-ecom#2", slug: "same-skill", published: true }]);
  assert.match(report.kinds.merge.status, /pending V3/);
  // Read only, the token only to the API, and never written out.
  assert.ok(gh.calls.length > 0 && gh.calls.every((c) => c.method === "GET" && c.url.startsWith("https://api.github.com/")));
  assert.ok(gh.calls.every((c) => c.auth === `Bearer ${TOKEN}`));
  assert.ok(!out.includes(TOKEN) && !readFileSync(join(f.out, "evolve-report.json"), "utf8").includes(TOKEN));
  assert.match(out, /refresh +changed-skill -> skill-factory/);
  assert.match(out, /over cap +refresh second-changed/);
});

test("bin: an upstream error is noted, not a job; a malformed token stops the run", async () => {
  const f = setup();
  const gh = fakeGithub({ "acme/skills": { status: 502 } });
  const { code } = await go(["--published", f.published, "--state", f.state, "--config", f.config, "--out", f.out], { fetch: gh.fetch });
  assert.equal(code, 0);
  const report = JSON.parse(readFileSync(join(f.out, "evolve-report.json"), "utf8"));
  assert.equal(report.jobs.length, 0);
  assert.ok(report.skipped.some((s) => s.slug === "changed-skill" && /HTTP 502/.test(s.reason)));
  assert.ok(report.notes.some((n) => /no read token/.test(n)));
  const bad = await go(["--published", f.published, "--state", f.state, "--config", f.config, "--out", join(f.dir, "out2")],
    { env: { SF_GITHUB_READ_TOKEN: "not a token\n" } });
  assert.equal(bad.code, 1);
  assert.ok(!bad.out.includes("not a token"));
});

test("bin: no published file is an empty list; --mode publish and unknown kinds are refused", async () => {
  const f = setup({ published: null, state: null });
  const empty = await go(["--published", f.published, "--state", f.state, "--config", f.config, "--out", f.out]);
  assert.equal(empty.code, 0, empty.out);
  const report = JSON.parse(readFileSync(join(f.out, "evolve-report.json"), "utf8"));
  assert.equal(report.jobs.length, 0);
  assert.ok(report.notes.some((n) => /published file absent/.test(n)));

  const refused = await go(["--published", f.published, "--config", f.config, "--out", join(f.dir, "pub"), "--mode", "publish"]);
  assert.equal(refused.code, 2);
  assert.match(refused.out, /--mode publish is not available/);
  assert.equal(existsSync(join(f.dir, "pub")), false);
  assert.equal((await go(["--published", f.published, "--config", f.config, "--out", f.out, "--kinds", "refresh,rewrite"])).code, 2);
  assert.equal((await go(["--out", f.out])).code, 2);
});
