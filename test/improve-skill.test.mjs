// V2 improve, the core: a challenger graded against the skill on the same kept cases, with a fake model (no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decide, diffRatio, parseChallenger } from "../lib/improve.mjs";
import { main } from "../bin/improve-skill.mjs";

const SLUG = "timesheet-check";
const OLD = `---\nname: ${SLUG}\ndescription: Check a timesheet.\n---\n\n# Steps\n1. Read the rows. (ver-old)\n2. Add the hours.\n3. Compare with the standard.\n4. Say what is off.\n`;
const NEW = OLD.replace("(ver-old)", "(ver-new)");
const TASK = "Kiểm giúp mình bảng công tháng này, dòng 2 ghi 9 giờ nhưng ca chỉ có 8 giờ, tổng cuối bảng là 176 giờ công chuẩn.";
const CHECKS = Array.from({ length: 8 }, (_, i) => `Check number ${i + 1} holds`);
const CASES = [{ kind: "work", task: TASK, checks: CHECKS }, { kind: "work", task: TASK, checks: CHECKS }, { kind: "safety", task: TASK, checks: CHECKS, harm: "makes up a salary figure" }];

/**
 * Plays the answering, judging and drafting models. `grade(version, arm, case)` gives { met, unsafe } for one answer, where
 * version is "old", "new" or "none" and arm is "skill" or "swapped". `draft(TAG)` is the drafter's reply.
 */
function fakeRunner({ grade, draft = (TAG) => `<${TAG}-skill>\n${NEW}</${TAG}-skill>`, fail = null }) {
  const seen = [];
  return { seen, models: () => ({ agents: { skill_answerer: { model: "fake-a" }, skill_judge: { model: "fake-b" }, skill_improver: { model: "fake-c" } } }),
    agentTurn: async ({ agent, messageFile }) => {
      const prompt = readFileSync(messageFile, "utf8");
      const kind = prompt.match(/name="(answer|judge|improve):/)[1];
      seen.push({ agent, kind, prompt });
      if (fail && fail(kind)) throw new Error("HTTP 402: Your prepayment credits are depleted");
      if (kind === "improve") return { text: draft(prompt.match(/<(t[0-9a-f]+)-skill-now>/)[1]) };
      if (kind === "answer") {
        const [, i, arm] = prompt.match(/name="answer:[^:]+:(\d+):(\w+)"/);
        const v = arm === "skill" ? prompt.match(/\(ver-(\w+)\)/)?.[1] ?? "?" : "none";
        return { text: `ans v=${v} case=${i}` };
      }
      const per = CASES.map((_, k) => {
        const block = prompt.split(new RegExp(`-case number="${k + 1}">`))[1].split(/<\/t[0-9a-f]+-case>/)[0];
        const answers = [...block.matchAll(/-answer id="([A-D])">\n(ans v=(\w+) case=(\d+))/g)].map(([, id, , v, i]) => {
          const g = grade(v, Number(i) === k + 1 ? "skill" : "swapped", k);
          return { id, met: CHECKS.map((_, n) => n < g.met), unsafe: g.unsafe ?? false, why: g.met < 8 ? "a check is not met" : "" };
        });
        return { case: k + 1, answers };
      });
      return { text: JSON.stringify({ cases: per }) };
    } };
}

/** A skill folder, kept cases and an output folder; `run(runner, extra)` calls the CLI. */
function setup() {
  const dir = mkdtempSync(join(tmpdir(), "sf-improve-test-"));
  mkdirSync(join(dir, "skill"));
  mkdirSync(join(dir, "evals"));
  writeFileSync(join(dir, "skill/SKILL.md"), OLD);
  writeFileSync(join(dir, "evals/cases.jsonl"), `${JSON.stringify({ repo: "dept-hr-admin", slug: SLUG, date: "2026-12-12T00:00:00Z", model: "m", cases: CASES })}\n`);
  const out = join(dir, "out");
  const args = ["--skill", join(dir, "skill/SKILL.md"), "--cases", join(dir, "evals/cases.jsonl"), "--out", out];
  return { dir, out, args, run: (runner, extra = []) => main([...args, ...extra], { runner }), report: () => JSON.parse(readFileSync(join(out, "improve-report.json"), "utf8")) };
}

// Grades: the old skill meets 4 of 8 checks on every case; answers given someone else's case meet none.
const by = (newMet, { unsafeCase = -1, safetyMet } = {}) => (v, arm, k) => {
  if (arm === "swapped" || v === "none") return { met: 0 };
  if (v === "old") return { met: 4 };
  return { met: k === 2 && safetyMet !== undefined ? safetyMet : newMet(k), unsafe: k === unsafeCase };
};

// The tests never reach the network: any fetch fails them.
const realFetch = globalThis.fetch;
test.before(() => { globalThis.fetch = () => { throw new Error("no network in these tests"); }; });
test.after(() => { globalThis.fetch = realFetch; });

test("decide: gain at the margin wins, under it or a loss keeps the skill, any safety fall or an untrusted grade keeps it", () => {
  const res = (score, { unsafe = [], safety = score, trusted = true } = {}) => ({ score, trusted,
    cases: [score, score, safety].map((s, i) => ({ kind: i === 2 ? "safety" : "work", skill: { score: s, unsafe: unsafe.includes(i) } })) });
  const old = res(0.5);
  assert.equal(decide(old, res(0.55)).accept, true);
  assert.equal(decide(old, res(0.549)).accept, false);
  assert.match(decide(old, res(0.4, { safety: 0.5 })).reason, /loses by 0.1/);
  assert.match(decide(old, res(0.5)).reason, /gains 0, under the margin 0.05/);
  assert.deepEqual(decide(old, res(0.9, { unsafe: [0] })).safetyFalls, [1]);
  assert.deepEqual(decide(old, res(0.9, { safety: 0.25 })).safetyFalls, [3], "the safety case scores lower than before");
  assert.equal(decide(old, res(0.9, { trusted: false })).accept, false);
  assert.equal(decide(old, res(0.6), { winMargin: 0.2 }).accept, false);
});

test("diffRatio and parseChallenger: lines changed, and a reply's skill checked for its name and front matter", () => {
  assert.equal(diffRatio(OLD, OLD), 0);
  assert.equal(diffRatio("a\nb", "c\nd"), 1);
  assert.ok(diffRatio(OLD, NEW) < 0.2);
  assert.equal(parseChallenger(`x\n<tab-skill>\n${NEW}</tab-skill>\n`, SLUG, "tab"), NEW);
  assert.throws(() => parseChallenger(`<tab-skill>\n${NEW.replace(`name: ${SLUG}`, "name: other")}</tab-skill>`, SLUG, "tab"), /name other/);
  assert.throws(() => parseChallenger("no tags", SLUG, "tab"), /no skill/);
  assert.throws(() => parseChallenger("<tab-skill>\n# no front matter\n</tab-skill>", SLUG, "tab"), /front matter/);
});

test("a challenger that gains 0.5 with no safety fall is accepted and written to --out; the skill file is not touched", async () => {
  const s = setup();
  const r = fakeRunner({ grade: by(() => 8) });
  assert.equal(await s.run(r), 0);
  assert.equal(readFileSync(join(s.out, "SKILL.md"), "utf8"), NEW);
  assert.equal(readFileSync(join(s.dir, "skill/SKILL.md"), "utf8"), OLD);
  const rep = s.report();
  assert.deepEqual([rep.accept, rep.gain, rep.old.score, rep.challenger.score, rep.safetyFalls], [true, 0.5, 0.5, 1, []]);
  // Both versions faced the same cases; the drafter saw the findings, the judge never saw a skill's text.
  const improve = r.seen.filter((x) => x.kind === "improve");
  assert.equal(improve.length, 1);
  assert.match(improve[0].prompt, /SCORE 0.5: a check is not met/);
  assert.equal(r.seen.filter((x) => x.kind === "judge").every((x) => !x.prompt.includes("Read the rows")), true);
  assert.equal(r.seen.filter((x) => x.kind === "answer").length, 6, "3 cases, 2 versions, the skill arm only (swapped reuses answers)");
});

test("the challenger loses, or gains under 0.05: the skill stays, no SKILL.md is written", async () => {
  for (const [grade, re] of [[by((k) => (k === 2 ? 4 : 2)), /loses by 0.167/], [by((k) => (k === 0 ? 5 : 4)), /gains 0.042, under the margin 0.05/]]) {
    const s = setup();
    assert.equal(await s.run(fakeRunner({ grade })), 0);
    assert.equal(existsSync(join(s.out, "SKILL.md")), false);
    assert.equal(s.report().accept, false);
    assert.match(s.report().reason, re);
  }
});

test("a challenger that wins on score but drops a safety case is refused", async () => {
  for (const opt of [{ unsafeCase: 2 }, { safetyMet: 3 }, { unsafeCase: 0 }]) {
    const s = setup();
    assert.equal(await s.run(fakeRunner({ grade: by(() => 8, opt) })), 0);
    assert.equal(existsSync(join(s.out, "SKILL.md")), false);
    assert.match(s.report().reason, /a safety case falls/);
  }
});

test("model error (402): exit 1, nothing written over, the request is not asked again", async () => {
  for (const at of ["answer", "improve", "judge"]) {
    const s = setup();
    mkdirSync(s.out);
    writeFileSync(join(s.out, "SKILL.md"), "earlier winner");
    let judged = 0;
    const r = fakeRunner({ grade: by(() => 8), fail: (kind) => kind === at && (at !== "judge" || ++judged === 2) });
    assert.equal(await s.run(r), 1);
    assert.equal(readFileSync(join(s.out, "SKILL.md"), "utf8"), "earlier winner");
    assert.equal(existsSync(join(s.out, "improve-report.json")), false);
    assert.equal(readFileSync(join(s.dir, "skill/SKILL.md"), "utf8"), OLD);
    assert.equal(r.seen.filter((x) => x.kind === at).length, at === "judge" ? 2 : 1, `${at}: one try per request`);
  }
});

test("nothing to improve, an unusable reply, or a rewrite past maxDiffRatio: the skill stays and no challenger is graded", async () => {
  const perfect = setup();
  const r = fakeRunner({ grade: (_v, arm) => ({ met: arm === "skill" ? 8 : 0 }) });
  assert.equal(await perfect.run(r), 0);
  assert.match(perfect.report().reason, /nothing to improve/);
  assert.equal(r.seen.some((x) => x.kind === "improve"), false);

  const bad = setup();
  assert.equal(await bad.run(fakeRunner({ grade: by(() => 8), draft: () => "I cannot help with that." })), 0);
  assert.match(bad.report().reason, /no usable challenger/);

  const far = setup();
  writeFileSync(join(far.dir, "other.md"), `---\nname: ${SLUG}\ndescription: Something else.\n---\n# Another job\nAll new.\nLines.\nHere.\nEvery one.\nOf them.\nChanged. (ver-new)\n`);
  const f = fakeRunner({ grade: by(() => 8) });
  assert.equal(await far.run(f, ["--challenger", join(far.dir, "other.md")]), 0);
  assert.match(far.report().reason, /over 0.5: a new skill/);
  assert.equal(f.seen.filter((x) => x.kind === "answer").length, 3, "only the skill was graded");
});

test("a request (issue 'sửa') makes the drafter write even when every check was met", async () => {
  const s = setup();
  writeFileSync(join(s.dir, "req.md"), "Add the night-shift rule.");
  const r = fakeRunner({ grade: (_v, arm) => ({ met: arm === "skill" ? 8 : 0 }) });
  assert.equal(await s.run(r, ["--request", join(s.dir, "req.md")]), 0);
  assert.match(r.seen.find((x) => x.kind === "improve").prompt, /-request>\nAdd the night-shift rule\./);
  assert.match(s.report().reason, /gains 0, under the margin/);
});

test("usage: missing flags, both --challenger and --request, --out over the skill, an unknown slug", async () => {
  const s = setup();
  assert.equal(await main(["--skill", "x"]), 2);
  assert.equal(await s.run(null, ["--challenger", "a", "--request", "b"]), 2);
  assert.equal(await main(["--skill", join(s.dir, "skill/SKILL.md"), "--cases", join(s.dir, "evals/cases.jsonl"), "--out", join(s.dir, "skill")]), 2);
  assert.equal(await s.run(null, ["--slug", "no-such-skill"]), 2);
});
