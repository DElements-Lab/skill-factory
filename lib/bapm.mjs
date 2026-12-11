// The BA/PM review of catalog skills (docs/skill-review.md; config/review-criteria.json): one verdict per criterion,
// written into the `review` field of each catalog row by bin/bapm-review.mjs in sf_nightly. Pure: the caller reads the
// catalog, the SKILL.md texts and the open issues.
// Rule criteria are measured here (0 USD). Model criteria (correct, complete, gaps, needed) come with layer 4 and a
// catalog batch (M4), the data criterion (used) with sf_evolve: until then they are `unknown`, which never fails a skill.
// A criterion whose threshold is null runs as `info` (config/review-criteria.json _about): it is measured and shown,
// it does not decide the verdict, until BA/PM set the threshold from the numbers.
import { normalise, parseSkill } from "./skillfile.mjs";
import { scanText } from "./checks.mjs";
import { normName } from "./dedup.mjs";

export const REVIEW_REPORT = "review-report.json";
export const MERGE_QUEUE = "merge-queue.json";
const GATES = ["block", "warn", "info"];
const MEASURES = ["rule", "model", "data"];
const DAY = 86400000;
// Layer 3 findings about form, not about safety: the catalog's skills were written for agents with shells and links.
const FORM_ONLY = new Set(["code block language not allowed", "code block without a language", "links outside github.com"]);
// A worked example (input and output) and a stated output: the factory template says the output under "Expected result",
// the IT skills under "Output format" (measured on the 72 catalog skills, M2b: 7 worked examples, 46 stated outputs).
const EXAMPLE_RE = /^#{1,6}\s.*\b(examples?|ví dụ|sample)\b|\b(example (input|output|request|prompt)|for example|e\.g\.|ví dụ)\b/im;
const OUTPUT_RE = /^#{1,6}\s.*\b(examples?|ví dụ|samples?|expected (result|output)|output format|report format|outputs?)\b|^\s*[-*]?\s*\**(input|output|inputs|outputs|đầu vào|đầu ra)\**\s*:/im;
// What Gemini web cannot do for a staff member (user's choice 10/12): run a command, a local tool or an MCP server.
const NOT_IN_GEMINI = /^(command|tool|mcp):/;

/** config/review-criteria.json, checked at the edge. */
export function loadCriteria(raw) {
  const c = typeof raw === "string" ? JSON.parse(raw) : raw;
  const need = (ok, what) => {
    if (!ok) throw new Error(`review-criteria.json: ${what}`);
  };
  need(typeof c?.version === "string" && Array.isArray(c.criteria) && c.criteria.length, "version and criteria");
  const ids = new Set();
  for (const k of c.criteria) {
    need(/^[a-z][a-z0-9_]{1,40}$/.test(k?.id ?? "") && !ids.has(k.id), `criterion id "${k?.id}"`);
    ids.add(k.id);
    need(["ba", "pm"].includes(k.by) && MEASURES.includes(k.measure) && GATES.includes(k.gate), `${k.id}: by, measure, gate`);
    need(k.threshold === null || (typeof k.threshold === "number" && k.threshold >= 0), `${k.id}: threshold null or a number`);
    need(k.rules === undefined || (Array.isArray(k.rules) && k.rules.every((l) => typeof l === "string" && l)), `${k.id}: rules a list of rules.tsv labels`);
  }
  return c;
}

/** The gate a criterion runs with now: its own once a threshold is set, info before. */
export const effectiveGate = (k) => (k.threshold === null ? "info" : k.gate);

/**
 * Layer 3 on a catalog skill's text, split for the review: `fails` are the safety refusals (the rules.tsv labels the
 * safe criterion lists, and layer 3's own checks: hidden characters, encoded blobs, hidden HTML), `warns` the rest of
 * the findings (other refusals, warnings) for quality, whether the text states its output and whether it shows a worked
 * example.
 * @param {string[]|null} safeLabels the safe criterion's `rules` (finding labels of rules.tsv or of layer 3's own checks);
 *   null: every refusal is a safety one
 */
export function textFindings(text, rules, safeLabels = null) {
  const doc = normalise(String(text));
  const body = parseSkill(doc).body;
  const scan = scanText(doc, { origin: "manual-import", rules, allowedCodeLanguages: [] });
  const safety = (f) => !safeLabels || safeLabels.includes(f.rule);
  const shown = (list) => [...new Set(list.filter((f) => !FORM_ONLY.has(f.rule)).map((f) => f.rule))];
  return { fails: shown(scan.fails.filter(safety)), warns: shown([...scan.fails.filter((f) => !safety(f)), ...scan.warns]), output: OUTPUT_RE.test(body), example: EXAMPLE_RE.test(body) };
}

const result = (verdict, value, why) => ({ verdict, value, why: String(why).slice(0, 200) });
const pass = (value, why) => result("pass", value, why);
const fail = (value, why) => result("fail", value, why);
const unknown = (why) => result("unknown", null, why);

/**
 * The rule measures, one function per criterion id. ctx: { findings (textFindings or null when the text could not be
 * read), calls (call node ids of the row's artefact, null when the graph has none), pairs (same file or same name),
 * closest (best neighbour score of another name), issues (open issues naming the slug, null when unread), now }.
 */
const RULES = {
  quality: (row, ctx) => {
    if (!ctx.findings) return unknown("SKILL.md not read");
    // A worked example is a hint, not a problem (M2b): only 7 of 72 skills have one; a stated output is required.
    const problems = [...ctx.findings.warns.map((w) => `layer 3: ${w}`), ...(ctx.findings.output ? [] : ["no stated output"])];
    const hint = ctx.findings.example ? "" : " (hint: add a worked example)";
    return problems.length ? fail(problems.length, `${problems.join("; ")}${hint}`) : pass(0, `no layer 3 warning, states its output${hint}`);
  },
  issues: (row, ctx, k) => {
    if (ctx.issues === null) return unknown("issues not read");
    return ctx.issues > (k.threshold ?? 0) ? fail(ctx.issues, `${ctx.issues} open issues name ${row.slug}`) : pass(ctx.issues, "no open issue names it");
  },
  gemini_web: (row, ctx, k) => {
    if (ctx.calls === null) return unknown("no structure in the catalog graph");
    const need = ctx.calls.filter((c) => NOT_IN_GEMINI.test(c));
    return need.length > (k.threshold ?? 0) ? fail(need.length, `needs ${need.slice(0, 5).join(", ")}`) : pass(0, "no command, tool or MCP");
  },
  department: (row) => (row.departmentBy === "shared"
    ? fail(row.departmentBy, `no department sure: common, labels ${row.labels.join(", ") || "none"}`)
    : pass(row.departmentBy, `${row.department} by ${row.departmentBy}`)),
  not_duplicate: (row, ctx, k) => {
    if (row.status === "superseded") return pass(0, `superseded by ${row.supersededBy ?? "a released copy"}`);
    if (ctx.pairs.length) return fail(1, ctx.pairs.map((p) => `${p.why} as ${p.other}`).join("; "));
    if (k.threshold !== null && ctx.closest && ctx.closest.score >= k.threshold) return fail(ctx.closest.score, `neighbour ${ctx.closest.id} at ${ctx.closest.score}`);
    return pass(ctx.closest?.score ?? 0, ctx.closest ? `closest ${ctx.closest.slug} ${ctx.closest.score}` : "no neighbour");
  },
  licence: (row) => {
    const origin = row.source?.origin;
    if (origin === "repo" || origin === "generated") return pass(origin, origin === "repo" ? "written in a company repo" : "drafted in-house from company sources");
    if (origin === "manual-import") return pass(origin, "imported by staff; layer 1 checked the licence list at import");
    return unknown(`origin ${origin ?? "missing"}`);
  },
  fresh: (row, ctx, k) => {
    const t = Date.parse(row.date ?? "");
    if (!Number.isFinite(t)) return unknown("no date");
    const days = Math.floor((ctx.now - t) / DAY);
    return days > (k.threshold ?? Infinity) ? fail(days, `last changed ${days} days ago`) : pass(days, `changed ${days} days ago`);
  },
  safe: (row, ctx, k) => {
    if (!ctx.findings) return unknown("SKILL.md not read");
    return ctx.findings.fails.length > (k.threshold ?? 0) ? fail(ctx.findings.fails.length, ctx.findings.fails.join("; ")) : pass(0, "no layer 3 refusal");
  },
  traceable: (row) => (row.source?.repo && row.commit
    ? pass(row.source.origin, `${row.source.repo}@${String(row.commit).slice(0, 12)}${row.source.text ? `, from ${row.source.text}` : ""}`)
    : fail(null, "no source repo or commit")),
};

/** The review of one row. */
export function reviewRow(row, ctx, criteria, date) {
  const results = {};
  let verdict = "pass";
  for (const k of criteria.criteria) {
    const gate = effectiveGate(k);
    const r = k.measure === "rule" && RULES[k.id] ? RULES[k.id](row, ctx, k)
      : unknown(k.measure === "model" ? "model criterion: layer 4 turn and catalog batch (M4)" : k.measure === "data" ? "measured after release by sf_evolve (rq2)" : "no rule for it yet");
    results[k.id] = { ...r, gate };
    if (r.verdict === "fail" && gate === "block") verdict = "fail";
    else if (r.verdict === "fail" && gate === "warn" && verdict === "pass") verdict = "warn";
  }
  return { criteria: criteria.version, date, verdict, results };
}

/**
 * What to do with a duplicate pair (item 4 of M2): a proposal for sf_evolve's merge (M5) and the people, never a change
 * made here. Older first: the copy is the newer one.
 */
export function duplicateProposal(a, b, why) {
  const [keep, other] = [a, b].sort((x, y) => String(x.date ?? "").localeCompare(String(y.date ?? "")) || x.id.localeCompare(y.id));
  if (keep.status !== "released" && other.status !== "released") return "both in old repos (legacy or superseded, read only): nothing to do until the old repos retire";
  if (keep.status !== other.status) {
    const [rel, leg] = keep.status === "released" ? [keep, other] : [other, keep];
    return leg.status === "superseded" ? `old copy ${leg.id} of released ${rel.id}: superseded in the catalog; the old repo is not changed`
      : `legacy ${leg.id} is an old copy of released ${rel.id}: mark the legacy row superseded; the old repo is not changed`;
  }
  if (why === "same file") return `same file in two released repos: keep ${keep.id} (${keep.department}, first released); remove ${other.id} from ${other.repo} or move it to common with a label (sf_evolve merge, M5)`;
  if (why === "same name") return `two skills named ${normName(keep.slug)} in released repos: read both; merge into ${keep.id} or rename one (sf_evolve merge, M5)`;
  return `same function by wording and structure (${why}): read both; merge into ${keep.id} or note why both are needed (sf_evolve merge, M5)`;
}

/**
 * Reviews every row. texts: id -> SKILL.md text or null; calls: id -> call node ids or null; issues: repo -> [{ title,
 * labels }] or null when the repo's issues could not be read.
 * @returns {{ rows: object[], report: object, lines: string[] }} rows with `review` set; the report for
 *   review-report.json; lines for the review section of CATALOG.md
 */
export function reviewCatalog(rows, { criteria, now, texts, calls, issues, rules, duplicates }) {
  const date = now.toISOString();
  const byId = new Map(rows.map((r) => [r.id, r]));
  const notDup = criteria.criteria.find((k) => k.id === "not_duplicate");
  const safeLabels = criteria.criteria.find((k) => k.id === "safe")?.rules ?? null;
  const scored = [...duplicates];
  // Pairs over the not_duplicate threshold that 1b's tests (file, name) miss: the neighbour lists hold them.
  if (notDup?.threshold !== null && notDup?.threshold !== undefined) {
    const seen = new Set(scored.map((p) => [p.a, p.b].sort().join("|")));
    for (const r of rows) {
      for (const n of r.neighbours ?? []) {
        const key = [r.id, n.id].sort().join("|");
        if (n.score >= notDup.threshold && byId.has(n.id) && !seen.has(key)) {
          seen.add(key);
          scored.push({ a: r.id, b: n.id, why: `score ${n.score}` });
        }
      }
    }
  }
  const pairsOf = new Map();
  const knownOf = new Map();
  for (const p of duplicates) {
    const [a, b] = [byId.get(p.a), byId.get(p.b)];
    knownOf.set(p.a, [...(knownOf.get(p.a) ?? []), p.b]);
    knownOf.set(p.b, [...(knownOf.get(p.b) ?? []), p.a]);
    // A legacy copy of a released skill is the legacy row's problem (superseded by Evo), not the released one's.
    if (!(a?.status === "released" && b?.status !== "released")) pairsOf.set(p.a, [...(pairsOf.get(p.a) ?? []), { other: p.b, why: p.why }]);
    if (!(b?.status === "released" && a?.status !== "released")) pairsOf.set(p.b, [...(pairsOf.get(p.b) ?? []), { other: p.a, why: p.why }]);
  }
  const mentions = (slug, list) => list.filter((i) => (i.labels ?? []).includes(slug) || new RegExp(`(^|[^a-z0-9-])${slug}([^a-z0-9-]|$)`, "i").test(i.title ?? "")).length;
  const out = rows.map((row) => {
    const text = texts.get(row.id) ?? null;
    const known = new Set(knownOf.get(row.id) ?? []);
    const closest = (row.neighbours ?? []).filter((n) => !known.has(n.id)).sort((a, b) => b.score - a.score)[0] ?? null;
    const repoIssues = issues.get(row.repo);
    const ctx = { now, findings: text === null ? null : textFindings(text, rules, safeLabels), calls: calls.get(row.id) ?? null,
      pairs: pairsOf.get(row.id) ?? [], closest, issues: repoIssues ? mentions(row.slug, repoIssues) : null };
    return { ...row, review: reviewRow(row, ctx, criteria, date) };
  });

  // Report: counts per criterion, the verdicts, rq3 (gemini_web by department), the duplicate proposals.
  const perCriterion = {};
  for (const k of criteria.criteria) {
    const c = { gate: effectiveGate(k), pass: 0, fail: 0, unknown: 0 };
    for (const r of out) c[r.review.results[k.id].verdict]++;
    perCriterion[k.id] = c;
  }
  const verdicts = { pass: 0, warn: 0, fail: 0 };
  for (const r of out) verdicts[r.review.verdict]++;
  const gemini = {};
  for (const r of out) {
    const d = (gemini[r.department] ??= { pass: 0, fail: 0, unknown: 0 });
    d[r.review.results.gemini_web?.verdict ?? "unknown"]++;
  }
  const outById = new Map(out.map((r) => [r.id, r]));
  const proposals = scored.map((p) => ({ ...p, proposal: duplicateProposal(outById.get(p.a), outById.get(p.b), p.why) }));
  // sf_evolve's merge queue (M5): pairs of two released skills, in the shape lib/evolve.mjs mergeInputs reads.
  const merge = proposals.filter((p) => outById.get(p.a).status === "released" && outById.get(p.b).status === "released")
    .map((p) => ({ skill: outById.get(p.a).slug, with: outById.get(p.b).slug, a: p.a, b: p.b, why: p.why, proposal: p.proposal, since: date }));
  const report = { date, criteria: criteria.version, rows: out.length, textsRead: out.filter((r) => texts.get(r.id) != null).length,
    verdicts, perCriterion, geminiWebByDepartment: gemini, duplicates: proposals };

  const lines = [`## BA/PM review (${date}, ${criteria.version})`, ``,
    `Verdicts: ${verdicts.pass} pass, ${verdicts.warn} warn, ${verdicts.fail} fail (fail: a block criterion failed; warn: a warn criterion failed).`,
    `A criterion with no threshold yet runs as info: counted, not deciding. Model criteria come in M4, "used" with sf_evolve.`, ``,
    `| criterion | by | gate now | pass | fail | unknown |`, `|---|---|---|---:|---:|---:|`,
    ...criteria.criteria.map((k) => `| ${k.id} | ${k.by} | ${perCriterion[k.id].gate} | ${perCriterion[k.id].pass} | ${perCriterion[k.id].fail} | ${perCriterion[k.id].unknown} |`),
    ``, `### Duplicates: proposals (nothing is removed by this review)`, ``];
  if (!proposals.length) lines.push(`none`);
  else lines.push(`| skill | other | why | proposal |`, `|---|---|---|---|`, ...proposals.map((p) => `| ${p.a} | ${p.b} | ${p.why} | ${p.proposal} |`));
  return { rows: out, report, lines, merge };
}
