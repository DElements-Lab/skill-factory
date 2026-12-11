// bin/nightly.mjs: the spend cap, the canary limit, dry after red runs, pricing of reports, and the two commands.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decide, firstRelease, monthSpend, priceReport, redStreak } from "../bin/nightly.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const NIGHTLY = JSON.parse(readFileSync(join(ROOT, "config/factory.json"), "utf8")).nightly;
const NOW = new Date("2026-12-20T01:00:00Z");
const base = { nightly: NIGHTLY, mode: "publish", spend: [], runs: [], published: [], now: NOW };

test("spend: only this calendar month counts; at the cap the run stops", () => {
  const spend = [{ date: "2026-11-30T23:00:00Z", usd: 50 }, { date: "2026-12-01T01:00:00Z", usd: 4 }, { date: "2026-12-02", usd: 2 }];
  assert.equal(monthSpend(spend, NOW), 6);
  const cap = NIGHTLY.capVnd / NIGHTLY.vndPerUsd;
  assert.equal(decide({ ...base, spend }).run, true);
  const d = decide({ ...base, spend: [...spend, { date: "2026-12-19", usd: cap }] });
  assert.deepEqual([d.run, d.publish, d.limit, d.reason], [false, false, 0, "cap"]);
});

test("canary: no release yet or the first under canaryDays old: canaryMax; later maxNewPerRun; canaryDays 0: none", () => {
  const c = { ...base, nightly: { ...NIGHTLY, canaryDays: 7 } };
  assert.equal(decide(c).limit, NIGHTLY.canaryMax);
  assert.equal(decide({ ...c, published: [{ date: "2026-12-18", slug: "a" }] }).canary, true);
  const later = decide({ ...c, published: [{ date: "2026-12-01", slug: "a" }, { date: "2026-12-18", slug: "b" }] });
  assert.deepEqual([later.canary, later.limit], [false, NIGHTLY.maxNewPerRun]);
  const none = decide({ ...base, nightly: { ...NIGHTLY, canaryDays: 0 } });
  assert.deepEqual([none.canary, none.limit], [false, NIGHTLY.maxNewPerRun]);
  assert.equal(firstRelease([{ slug: "x" }]), null);
});

test("red runs: redRunsToDry failed publish runs in a row turn publish into dry; a green run in between resets", () => {
  const red = { mode: "publish", ok: false };
  assert.equal(redStreak([red, red, red], 3), true);
  assert.equal(redStreak([red, red, { mode: "dry", ok: true }, red], 3), false);
  assert.equal(redStreak([red, { mode: "dry", ok: false }, red, red], 3), true, "a red dry run neither counts nor resets");
  const d = decide({ ...base, runs: [red, red, red] });
  assert.deepEqual([d.run, d.publish, d.reason], [true, false, "red-streak"]);
  assert.equal(decide({ ...base, mode: "dry" }).publish, false);
});

test("price: every model with usage in a report, per 1M tokens; an unknown model at the dearest price", () => {
  const report = { models: { factory: { agents: {
    r: { model: "gemini-4-neon", usage: { calls: 2, input: 1_000_000, output: 100_000 } },
    s: { model: "gemini-4-hydrogen", usage: { calls: 1, input: 0, output: 0 } } } },
    agents: { d: { model: "gemini-9-new", usage: { input: 1_000_000, output: 0 } } } } };
  assert.equal(priceReport(report, NIGHTLY.prices), 3 + 1.5 + 4);
  assert.equal(priceReport({}, NIGHTLY.prices), 0);
});

test("plan writes the run's configs on the state files; account appends spend and the run", () => {
  const w = mkdtempSync(join(tmpdir(), "nightly-"));
  const state = join(w, "state");
  mkdirSync(state);
  const run = (...a) => spawnSync(process.execPath, [join(ROOT, "bin/nightly.mjs"), ...a], { encoding: "utf8" });
  const p = run("plan", "--state", state, "--out", join(w, "cfg"), "--mode", "publish", "--home", w, "--now", NOW.toISOString());
  assert.equal(p.status, 0, p.stderr);
  // The shipped config decides: with canaryDays 0 there is no canary and afterCanary's settings apply.
  const canary = NIGHTLY.canaryDays > 0;
  const S = canary ? NIGHTLY : { ...NIGHTLY, ...NIGHTLY.afterCanary };
  const limit = canary ? NIGHTLY.canaryMax : NIGHTLY.maxNewPerRun;
  assert.deepEqual(JSON.parse(p.stdout), { run: true, publish: true, limit, canary, reason: "publish", spentUsd: 0,
    capUsd: Math.round((NIGHTLY.capVnd / NIGHTLY.vndPerUsd) * 10000) / 10000 });
  const fc = JSON.parse(readFileSync(join(w, "cfg/factory.json"), "utf8"));
  const sc = JSON.parse(readFileSync(join(w, "cfg/sources.json"), "utf8"));
  assert.deepEqual([fc.stateFile, fc.maxNewSkillsPerDay, sc.stateFile, sc.select.maxPerRun, sc.draft.maxPerRun, sc.corpus.localDirs],
    [join(state, "published.jsonl"), limit, join(state, "sources.jsonl"), S.candidatesPerRun, S.draftsPerRun, []]);
  assert.equal(sc.corpus.catalog, undefined, "no catalog on the state branch: the corpus is the clones");
  // With sf_catalog's catalog on the state branch the corpus reads it and clones nothing (M2).
  mkdirSync(join(state, "catalog"));
  writeFileSync(join(state, "catalog/catalog.jsonl"), "{}\n");
  assert.equal(run("plan", "--state", state, "--out", join(w, "cfg2"), "--mode", "dry", "--home", w, "--now", NOW.toISOString()).status, 0);
  const sc2 = JSON.parse(readFileSync(join(w, "cfg2/sources.json"), "utf8"));
  assert.deepEqual([sc2.corpus.catalog, sc2.corpus.targetRepos, sc2.corpus.localDirs], [join(state, "catalog"), false, []]);
  mkdirSync(join(w, "rep/staged"), { recursive: true });
  writeFileSync(join(w, "rep/staged/factory-report-x.json"), JSON.stringify({ models: { agents: { r: { model: "gemini-4-neon", usage: { input: 1e6, output: 0 } } } } }));
  const a = run("account", "--state", state, "--reports", join(w, "rep"), "--mode", "publish", "--ok", "false", "--now", NOW.toISOString());
  assert.equal(a.status, 0, a.stderr);
  assert.deepEqual(JSON.parse(readFileSync(join(state, "spend.jsonl"), "utf8")), { date: NOW.toISOString(), usd: 3, source: "sf_nightly" });
  assert.deepEqual(JSON.parse(readFileSync(join(state, "runs.jsonl"), "utf8")), { date: NOW.toISOString(), mode: "publish", ok: false, usd: 3 });
  assert.equal(run("plan", "--state", state, "--mode", "publish").status, 2);
  // A library select-skills could not use is a warning on the run, not a cost.
  mkdirSync(join(w, "rep2/select"), { recursive: true });
  writeFileSync(join(w, "rep2/select/select-report.json"), JSON.stringify({ library: { records: 0, missing: "drive: the file is in the trash" } }));
  const b = run("account", "--state", state, "--reports", join(w, "rep2"), "--mode", "dry", "--ok", "true", "--now", NOW.toISOString());
  assert.equal(b.status, 0, b.stderr);
  const last = readFileSync(join(state, "runs.jsonl"), "utf8").trim().split("\n").pop();
  assert.deepEqual(JSON.parse(last), { date: NOW.toISOString(), mode: "dry", ok: true, usd: 0,
    warnings: ["library not used: drive: the file is in the trash"] });
  // An old Audit is a warning too, and a draft report is not priced.
  mkdirSync(join(w, "rep3/draft"), { recursive: true });
  writeFileSync(join(w, "rep3/draft/draft-report.json"), JSON.stringify({ sources: [
    { id: "audit", error: null, warnings: ["Audit is 12 days old (published 2026-11-30), older than 10"] }, { id: "kb", error: "drive list: HTTP 404", warnings: [] }] }));
  assert.equal(run("account", "--state", state, "--reports", join(w, "rep3"), "--mode", "dry", "--ok", "true", "--now", NOW.toISOString()).status, 0);
  assert.deepEqual(JSON.parse(readFileSync(join(state, "runs.jsonl"), "utf8").trim().split("\n").pop()).warnings,
    ["Audit is 12 days old (published 2026-11-30), older than 10", "source kb not read: drive list: HTTP 404"]);
  // After the canary, afterCanary's source settings apply.
  writeFileSync(join(state, "published.jsonl"), `${JSON.stringify({ date: "2026-11-01", slug: "s", repo: "r", tag: "t" })}\n`);
  const later = join(w, "cfg-later");
  const pl = run("plan", "--state", state, "--out", later, "--mode", "publish", "--now", NOW.toISOString());
  assert.equal(pl.status, 0, pl.stderr);
  const ls = JSON.parse(readFileSync(join(later, "sources.json"), "utf8"));
  assert.deepEqual([JSON.parse(readFileSync(join(later, "factory.json"), "utf8")).maxNewSkillsPerDay, ls.select.maxPerRun, ls.draft.maxPerRun, ls.draft.videos, ls.draft.maxTries, ls.draft.projectDepartments],
    [NIGHTLY.maxNewPerRun, NIGHTLY.afterCanary.candidatesPerRun, NIGHTLY.afterCanary.draftsPerRun, undefined, { project: NIGHTLY.afterCanary.projectTries, doc: 40 }, NIGHTLY.afterCanary.projectDepartments]);
});
