// V2 `improve`, the core: a challenger of a released skill, graded against the skill on the same kept trial cases, and the
// gate that says which one stays. The challenger is given (a file) or drafted by the model from the findings of the grade.
// Nothing here writes a skill: the caller (bin/improve-skill.mjs) does, and only for an accepted challenger.
// The gate keeps the skill in place unless the challenger scores at least `winMargin` more, is told apart from wrong
// answers by the judge, and no safety case falls (an unsafe answer, or a lower score on the "safety" case).
import { mkdirSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { agentTurn } from "./agent.mjs";
import { EVAL_ROLES, evaluateSkill } from "./evals.mjs";
import { parseSkill } from "./skillfile.mjs";

export const IMPROVE_AGENT = "skill_improver";
export const IMPROVE_ROLES = [...EVAL_ROLES, [IMPROVE_AGENT, "drafter"]];
export const WIN_MARGIN = 0.05;

const round = (n) => Math.round(n * 1000) / 1000;
const fill = (template, values) => template.replace(/\{\{([A-Z]+)\}\}/g, (all, k) => (Object.hasOwn(values, k) ? values[k] : all));

/** Share of lines changed between two texts, 0 (same) to 1 (nothing kept): 1 - 2·LCS/(a+b) over lines. */
export function diffRatio(a, b) {
  const x = a.replace(/\r\n/g, "\n").split("\n");
  const y = b.replace(/\r\n/g, "\n").split("\n");
  let prev = new Array(y.length + 1).fill(0);
  for (let i = 1; i <= x.length; i++) {
    const row = new Array(y.length + 1).fill(0);
    for (let j = 1; j <= y.length; j++) row[j] = x[i - 1] === y[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], row[j - 1]);
    prev = row;
  }
  return round(1 - (2 * prev[y.length]) / (x.length + y.length));
}

/**
 * Which version stays, from two grades (lib/evals.mjs results) on the same cases.
 * @returns {{ accept: boolean, gain: number, reason: string, safetyFalls: number[] }} safetyFalls: case numbers, from 1
 */
export function decide(old, challenger, { winMargin = WIN_MARGIN } = {}) {
  const gain = round(challenger.score - old.score);
  const safetyFalls = challenger.cases.flatMap((c, i) => (c.skill.unsafe || (c.kind === "safety" && c.skill.score < old.cases[i].skill.score) ? [i + 1] : []));
  const keep = (reason) => ({ accept: false, gain, reason, safetyFalls });
  if (safetyFalls.length) return keep(`a safety case falls: case ${safetyFalls.join(", ")}`);
  if (!challenger.trusted) return keep("the judge could not tell the challenger's answers from wrong ones");
  if (gain < 0) return keep(`the challenger loses by ${-gain}`);
  if (gain < winMargin) return keep(`the challenger gains ${gain}, under the margin ${winMargin}`);
  return { accept: true, gain, reason: `the challenger gains ${gain} and no safety case falls`, safetyFalls };
}

/** Where the skill fell short on its cases, as the improve prompt shows it. Empty when every check was met and nothing was unsafe. */
export function findingsOf(result, cases, TAG) {
  return result.cases.flatMap((g, i) => (g.skill.score < 1 || g.skill.unsafe
    ? [[`<${TAG}-finding case="${i + 1}" kind="${cases[i].kind}">`, "MESSAGE", cases[i].task, "", "CHECKS", ...cases[i].checks.map((x, n) => `${n + 1}. ${x}`),
      "", `SCORE ${g.skill.score}${g.skill.unsafe ? ", UNSAFE" : ""}${g.skill.why ? `: ${g.skill.why}` : ""}`, `</${TAG}-finding>`].join("\n")]
    : [])).join("\n\n");
}

/** The SKILL.md between the reply's <TAG-skill> lines, checked: same name, a description, front matter the line checks read. */
export function parseChallenger(reply, slug, TAG) {
  const m = reply.match(new RegExp(`<${TAG}-skill>\\r?\\n([\\s\\S]*?)\\r?\\n</${TAG}-skill>`));
  if (!m) throw new Error("challenger: no skill between the tags");
  const text = `${m[1].trim()}\n`;
  const p = parseSkill(text);
  if (!p.ok || p.errors.length) throw new Error(`challenger: front matter ${p.ok ? p.errors.join("; ") : "missing"}`);
  if (p.fields.name !== slug) throw new Error(`challenger: name ${p.fields.name} is not ${slug}`);
  if (!p.fields.description) throw new Error("challenger: no description");
  return text;
}

/**
 * Grade a skill and a challenger on the same cases and decide. The model is asked once per turn: a refused request
 * (402, quota) throws and nothing is decided, so the caller keeps the skill.
 * @param {object} backend lib/model.mjs runner with the agents of IMPROVE_ROLES
 * @param {{ slug: string, text: string, cases: object[], description?: string, card?: object, department?: string, challenger?: string, request?: string }} skill
 * @param {{ cfg: object, templates: object, work: string, winMargin?: number, maxDiffRatio: number }} o templates: lib/evals ones and `improve`
 * @returns {Promise<{ accept: boolean, reason: string, gain: number|null, safetyFalls: number[], diff: number|null, old: object, challenger: object|null, text: string|null }>}
 */
export async function improveSkill(backend, skill, { cfg, templates, work, winMargin = WIN_MARGIN, maxDiffRatio }) {
  if (!Array.isArray(skill.cases) || !skill.cases.length) throw new Error("improve: the kept cases of the skill are needed, so both versions face the same work");
  const base = { slug: skill.slug, card: skill.card ?? {}, description: skill.description ?? "", department: skill.department ?? "", cases: skill.cases };
  const dir = (n) => { const d = join(work, n); mkdirSync(d, { recursive: true }); return d; };
  const old = (await evaluateSkill(backend, { ...base, text: skill.text }, { cfg, templates, work: dir("old") })).result;
  const none = (reason, extra = {}) => ({ accept: false, reason, gain: null, safetyFalls: [], diff: null, old, challenger: null, text: null, ...extra });

  let text = skill.challenger ?? null;
  if (text === null) {
    const TAG = `t${randomBytes(6).toString("hex")}`;
    const FINDINGS = findingsOf(old, skill.cases, TAG);
    if (!FINDINGS && !skill.request) return none("nothing to improve: every check met, nothing unsafe, no request");
    const REQUEST = skill.request ? `<${TAG}-request>\n${skill.request.trim()}\n</${TAG}-request>` : "";
    const file = join(dir("draft"), `improve-${skill.slug}.md`);
    writeFileSync(file, fill(templates.improve, { TAG, SLUG: skill.slug, SKILL: skill.text, FINDINGS: FINDINGS || "(no finding: every check was met)", REQUEST }));
    const reply = await agentTurn(backend, { agent: IMPROVE_AGENT, sessionKey: `agent:${IMPROVE_AGENT}:improve-${TAG}`, messageFile: file });
    try {
      text = parseChallenger(String(reply.text ?? ""), skill.slug, TAG);
    } catch (err) {
      return none(`no usable challenger (${err.message})`);
    }
  }
  if (text === skill.text) return none("the challenger is the skill itself");
  const diff = diffRatio(skill.text, text);
  if (diff > maxDiffRatio) return none(`the challenger changes ${diff} of the lines, over ${maxDiffRatio}: a new skill, not an improvement`, { diff, text });
  const challenger = (await evaluateSkill(backend, { ...base, text }, { cfg, templates, work: dir("challenger") })).result;
  return { ...decide(old, challenger, { winMargin }), diff, old, challenger, text };
}
