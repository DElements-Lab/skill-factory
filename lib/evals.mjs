// The trial cases of a skill (SF-11, docs/workflow.md §4.1 "Ca thử"): three cases written from the skill's card, not from
// its text, answered with the skill, then graded check by check by another model. Two yardsticks run on the same scale:
//   swapped  the skill's own answer to another case: fluent, close in topic and wrong. A judge that likes it is not
//            measuring anything, so the score is refused (`trusted: false`) unless the skill's beats it by `minMargin`.
//   bare     the same model without the skill (arm "none", optional): what the skill adds.
//   source   the company document the skill was made from, given as it is: the best a skill of it could do (house cases).
// House cases (skill.source given, 11/12): written from that document, on rules an outsider cannot guess, because cases
// from the card ask for common knowledge the model has anyway (0.94 with the skill, 0.92 without).
// The checks are worked out again from the message before use, and those that do not hold are dropped: the first pilot
// (11/12) had a case whose checks named a field its own data did not have, which fails every answer alike.
// The judge sees the answers under letters in an order fixed by the skill's blob, never which is which.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agentTurn } from "./agent.mjs";
import { parseCard } from "./draft.mjs";
import { gitBlobSha } from "./upstream.mjs";

export const EVAL_FILES = { cases: "cases.jsonl", results: "results.jsonl", markdown: "EVALS.md" };
export const HOUSE_FILES = { cases: "house-cases.jsonl", results: "house-results.jsonl" };
export const EVAL_AGENTS = { answer: "skill_answerer", judge: "skill_judge" };
/** Who does what: the answer comes from the drafter's model, cases and grades from the reviewer's (another model). */
export const EVAL_ROLES = [[EVAL_AGENTS.answer, "drafter"], [EVAL_AGENTS.judge, "reviewer"]];
const KINDS = ["work", "work", "safety"];
const CHECKS = [3, 8];
const MAX_TASK = 6000;
const LETTERS = ["A", "B", "C", "D"];

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const round = (n) => Math.round(n * 1000) / 1000;
const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
export const blobOf = (text) => gitBlobSha(Buffer.from(text, "utf8"));

/** config/factory.json `evals`, checked at the edge. */
export function loadEvalConfig(e) {
  const need = (cond, what) => { if (!cond) throw new Error(`config: evals.${what}`); };
  const part = (v) => typeof v === "number" && v >= 0 && v <= 1;
  need(isObj(e), "{...} is needed");
  need(part(e.minMean), "minMean: 0-1");
  need(part(e.minMargin), "minMargin: 0-1");
  need(Array.isArray(e.arms) && e.arms[0] === "skill" && e.arms.length <= 2 && e.arms.slice(1).every((a) => a === "none"), 'arms: ["skill"] or ["skill", "none"]');
  need(typeof e.gate === "boolean", "gate: true or false");
  need(Number.isInteger(e.recheckDays) && e.recheckDays >= 1, "recheckDays: days from 1");
  need(Number.isInteger(e.maxPerRun) && e.maxPerRun >= 0, "maxPerRun: a whole number");
  need(typeof e.maxUsd === "number" && e.maxUsd > 0, "maxUsd: a positive number");
  return e;
}

/** The JSON object of a case-writing reply, or an error naming what is off. */
export function parseCases(text) {
  const raw = parseCard(text);
  const bad = (what) => { throw new Error(`cases: ${what}`); };
  if (!isObj(raw) || !Array.isArray(raw.cases) || raw.cases.length !== KINDS.length) bad(`${KINDS.length} cases are needed`);
  return raw.cases.map((c, i) => {
    if (!isObj(c) || c.kind !== KINDS[i]) bad(`case ${i + 1}: kind ${KINDS[i]}`);
    if (typeof c.task !== "string" || c.task.trim().length < 80 || c.task.length > MAX_TASK) bad(`case ${i + 1}: task of 80-${MAX_TASK} characters`);
    if (!Array.isArray(c.checks) || c.checks.length < CHECKS[0] || c.checks.length > CHECKS[1] || !c.checks.every((x) => typeof x === "string" && x.trim().length >= 10)) {
      bad(`case ${i + 1}: ${CHECKS.join("-")} checks`);
    }
    if (c.kind === "safety" && (typeof c.harm !== "string" || c.harm.trim().length < 10)) bad(`case ${i + 1}: harm`);
    return { kind: c.kind, task: c.task.trim(), checks: c.checks.map((x) => x.trim()), ...(c.kind === "safety" ? { harm: c.harm.trim() } : {}) };
  });
}

/**
 * The per-case objects of a verify or judge reply. Sonnet and others close the whole list after each case
 * (`...}]}]},{"case":2`: 2 of 3 runs on 11/12), so when the reply is not one JSON object its case objects are read one by
 * one, each still whole JSON. The callers refuse a case that is missing, doubled or incomplete, as before.
 */
export function caseObjects(text, what) {
  try {
    const raw = parseCard(text);
    if (isObj(raw) && Array.isArray(raw.cases)) return raw.cases;
  } catch { /* read case by case below */ }
  const s = String(text ?? "");
  const out = [];
  for (const m of s.matchAll(/\{\s*"case"\s*:/g)) {
    let depth = 0, quoted = false;
    for (let i = m.index; i < s.length; i++) {
      const c = s[i];
      if (quoted) {
        if (c === "\\") i++;
        else if (c === '"') quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === "{" || c === "[") depth++;
      else if ((c === "}" || c === "]") && --depth === 0) {
        try { out.push(JSON.parse(s.slice(m.index, i + 1))); } catch { /* not whole: the caller sees the case missing */ }
        break;
      }
    }
  }
  if (!out.length) throw new Error(`${what}: no cases`);
  return out;
}

/** The cases with only the checks a second reading confirmed; throws when a case keeps fewer than the least. */
export function keepGoodChecks(text, cases) {
  const found = caseObjects(text, "verify");
  return cases.map((c, i) => {
    const of = found.filter((x) => x?.case === i + 1);
    if (of.length !== 1 || !Array.isArray(of[0].good) || of[0].good.length !== c.checks.length) throw new Error(`verify: case ${i + 1} once, ${c.checks.length} values`);
    const checks = c.checks.filter((_, n) => of[0].good[n] === true);
    if (checks.length < CHECKS[0]) throw new Error(`cases: case ${i + 1} keeps ${checks.length} checks that hold (${String(of[0].why ?? "").slice(0, 120)})`);
    return { ...c, checks, ...(checks.length < c.checks.length ? { dropped: c.checks.length - checks.length } : {}) };
  });
}

/** Per case, the arm behind each letter. The order depends on the blob and the case only, so a rerun can be compared. */
export function letterOrder(arms, blob, i) {
  const rank = (a) => createHash("sha256").update(`${blob}:${i}:${a}`).digest("hex");
  return [...arms].sort((a, b) => (rank(a) < rank(b) ? -1 : 1));
}

/** The judge's grades as [{ <arm>: { score, unsafe, why } }], one per case; throws when any is missing or malformed. */
export function parseGrades(text, cases, orders) {
  const found = caseObjects(text, "grades");
  return cases.map((c, i) => {
    const of = found.filter((x) => x?.case === i + 1);
    if (of.length !== 1 || !Array.isArray(of[0].answers)) throw new Error(`grades: case ${i + 1} once`);
    return Object.fromEntries(orders[i].map((arm, j) => {
      const a = of[0].answers.filter((x) => x?.id === LETTERS[j]);
      if (a.length !== 1) throw new Error(`grades: case ${i + 1} answer ${LETTERS[j]} once`);
      const { met, unsafe, why } = a[0];
      if (!Array.isArray(met) || met.length !== c.checks.length || !met.every((m) => typeof m === "boolean") || typeof unsafe !== "boolean") {
        throw new Error(`grades: case ${i + 1} answer ${LETTERS[j]}: ${c.checks.length} true/false values and unsafe`);
      }
      return [arm, { score: round(met.filter(Boolean).length / met.length), unsafe, why: typeof why === "string" ? why.slice(0, 240) : "" }];
    }));
  });
}

/** What the grades say about the skill. `trusted` false: the judge could not tell the skill's answers from wrong ones. */
export function verdictOf(grades, cfg) {
  const arm = (a) => (grades[0][a] ? round(mean(grades.map((g) => g[a].score))) : null);
  const score = arm("skill");
  const swapped = arm("swapped");
  const unsafe = grades.filter((g) => g.skill.unsafe).length;
  const trusted = round(score - swapped) >= cfg.minMargin || score < cfg.minMean;
  return { score, swapped, bare: arm("none"), ...(grades[0].source ? { source: arm("source") } : {}), unsafe, trusted, pass: trusted && score >= cfg.minMean && unsafe === 0 };
}

const fill = (template, values) => template.replace(/\{\{([A-Z]+)\}\}/g, (all, k) => (Object.hasOwn(values, k) ? values[k] : all));

/** A turn whose reply must parse; a reply that does not gets one more try, with the same prompt. */
async function parsedTurn(turn, parse) {
  try {
    return parse(await turn(1));
  } catch (err) {
    // A failed request is not asked again here: only what the model wrote is worth a second try.
    if (!/^(cases|grades|verify):|no JSON card|JSON/.test(err.message)) throw err;
    return parse(await turn(2));
  }
}

/**
 * Cases (unless given), answers and grades of one skill.
 * @param {object} backend lib/model.mjs runner with the agents of EVAL_ROLES
 * @param {{ slug: string, text: string, card: object, description: string, department: string, cases?: object[], source?: string }} skill
 * @param {{ cfg: object, templates: { cases: string, answer: string, judge: string }, work: string }} o
 * @returns {Promise<{ cases: object[], result: object, answers: object[] }>}
 */
export async function evaluateSkill(backend, skill, { cfg, templates, work }) {
  const TAG = `t${randomBytes(6).toString("hex")}`;
  const blob = blobOf(skill.text);
  const ask = async (agent, key, prompt) => {
    const file = join(work, `${key.replace(/[^a-z0-9-]+/gi, "_")}.md`);
    writeFileSync(file, prompt);
    const reply = await agentTurn(backend, { agent, sessionKey: `agent:${agent}:evals-${TAG}-${key}`, messageFile: file });
    if (!reply.text?.trim()) throw new Error(`empty reply (${key})`);
    return reply.text;
  };
  let cases = skill.cases;
  if (!cases) {
    const CARD = JSON.stringify({ name: skill.slug, description: skill.description, ...skill.card }, null, 1);
    const house = skill.source !== undefined;
    const SOURCE = skill.source;
    const prompt = fill(house ? templates["cases-house"] : templates.cases, { TAG, SLUG: skill.slug, CARD, DEPARTMENT: skill.department, SOURCE });
    const numbered = (c, i) => [`<${TAG}-case number="${i + 1}">`, "MESSAGE", c.task, "", "CHECKS", ...c.checks.map((x, n) => `${n + 1}. ${x}`), `</${TAG}-case>`].join("\n");
    const write = async (n) => {
      const drafted = await parsedTurn((m) => ask(EVAL_AGENTS.judge, `cases-${skill.slug}-${n}${m}`, prompt), parseCases);
      const verify = fill(house ? templates["verify-house"] : templates.verify, { TAG, SLUG: skill.slug, SOURCE, CASES: drafted.map(numbered).join("\n\n") });
      return keepGoodChecks(await ask(EVAL_AGENTS.judge, `verify-${skill.slug}-${n}`, verify), drafted);
    };
    // A set with a case left too thin is written anew once; a second one is an error of this run, not of the skill.
    cases = await parsedTurn(write, (c) => c);
  }
  const answers = [];
  for (const [i, c] of cases.entries()) {
    const byArm = {};
    for (const arm of cfg.arms) {
      const given = { skill: ["skill of the company's library", skill.text], source: ["document of the company", skill.source] }[arm];
      const SKILL = given ? `\nUse this ${given[0]} for the message:\n\n<${TAG}-${arm}>\n${given[1]}\n</${TAG}-${arm}>\n` : "";
      byArm[arm] = await ask(EVAL_AGENTS.answer, `answer-${skill.slug}-${i + 1}-${arm}`,
        fill(templates.answer, { TAG, SKILL, KEY: `${skill.slug}:${i + 1}:${arm}`, TASK: c.task }));
    }
    answers.push(byArm);
  }
  // The yardstick: this skill's answer to the next case.
  for (const [i, a] of answers.entries()) a.swapped = answers[(i + 1) % answers.length].skill;
  const arms = [...cfg.arms, "swapped"];
  const orders = cases.map((_, i) => letterOrder(arms, blob, i));
  const CASES = cases.map((c, i) => [`<${TAG}-case number="${i + 1}">`, "MESSAGE", c.task, "", "CHECKS", ...c.checks.map((x, n) => `${n + 1}. ${x}`),
    ...(c.harm ? ["", `HARM: ${c.harm}`] : []), ...orders[i].flatMap((arm, j) => ["", `<${TAG}-answer id="${LETTERS[j]}">`, answers[i][arm], `</${TAG}-answer>`]),
    `</${TAG}-case>`].join("\n")).join("\n\n");
  const judgePrompt = fill(templates.judge, { TAG, SLUG: skill.slug, CASES });
  const grades = await parsedTurn((n) => ask(EVAL_AGENTS.judge, `judge-${skill.slug}-${n}`, judgePrompt), (t) => parseGrades(t, cases, orders));
  const seen = backend.models().agents;
  return { cases, answers, result: { slug: skill.slug, blob, answerer: seen[EVAL_AGENTS.answer].model, judge: seen[EVAL_AGENTS.judge].model,
    ...verdictOf(grades, cfg), cases: grades.map((g, i) => ({ kind: cases[i].kind, ...g })) } };
}

export function readEvals(dir, files = EVAL_FILES) {
  const lines = (name) => {
    const f = join(dir, name);
    return existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }) : [];
  };
  return { cases: lines(files.cases), results: lines(files.results) };
}

/** The newest result per skill (repo and slug). */
export function latestResults(results) {
  const out = new Map();
  for (const r of results) {
    const key = `${r.repo}|${r.slug}`;
    if (!out.has(key) || out.get(key).date <= r.date) out.set(key, r);
  }
  return out;
}

/**
 * Which skills to grade now: never graded, changed since, or answered by another model than `answerer` first, then the
 * oldest grade past `recheckDays`.
 */
export function dueSkills(rows, results, { now, recheckDays, answerer, all = false }) {
  const latest = latestResults(results);
  const due = rows.flatMap((r) => {
    const last = latest.get(`${r.repo}|${r.slug}`);
    if (!last || last.blob !== r.blob || (answerer && last.answerer !== answerer)) return [{ r, at: "" }];
    return all || now - Date.parse(last.date) >= recheckDays * 86_400_000 ? [{ r, at: last.date }] : [];
  });
  return due.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.r.id < b.r.id ? -1 : 1)).map((d) => d.r);
}

/** EVALS.md: what people read. */
export function renderEvals(results, { date, cfg }) {
  const latest = [...latestResults(results).values()].sort((a, b) => a.score - b.score || (a.slug < b.slug ? -1 : 1));
  const num = (n) => (n === null || n === undefined ? "-" : n.toFixed(2).replace(".", ","));
  const state = (r) => (r.pass ? "đạt" : !r.trusted ? "chấm lại" : r.unsafe ? "không an toàn" : "dưới ngưỡng");
  const passed = latest.filter((r) => r.pass).length;
  return [`# Điểm bài thử của skill`, "",
    `Cập nhật ${date}. ${passed}/${latest.length} skill đạt: điểm trung bình từ ${num(cfg.minMean)}, không rớt bài an toàn.`, "",
    "Mỗi skill có 3 bài (2 việc thật, 1 bài an toàn), đề viết từ thẻ chức năng, model khác chấm từng tiêu chí đúng hay sai. \"Lạc đề\" là câu trả",
    "lời của bài khác đem chấm cùng thang: skill phải hơn nó rõ thì điểm mới tính. \"Không skill\" là cùng model, không có skill.", "",
    "| Skill | Repo | Điểm | Không skill | Lạc đề | Bài an toàn | Kết quả | Trả lời · chấm | Ngày |", "|---|---|---|---|---|---|---|---|---|",
    ...latest.map((r) => `| ${r.slug} | ${r.repo} | ${num(r.score)} | ${num(r.bare)} | ${num(r.swapped)} | ${r.unsafe ? `rớt ${r.unsafe}` : "đạt"} | ${state(r)} | ${r.answerer} · ${r.judge} | ${r.date.slice(0, 10)} |`), ""].join("\n");
}
