#!/usr/bin/env node
// Grades the skills the factory made and released (SF-11), and grades old ones again (SF-12): three trial cases each, by
// lib/evals.mjs. Skills never graded, or changed since, go first; then the oldest grade past `evals.recheckDays`.
// The cases of a skill are written once and kept (evals/cases.jsonl), so two versions of it are compared on the same work.
// A skill below the bar is named (WARNING) and listed in EVALS.md; nothing is removed here: sf_revert does that, by hand.
// Usage: node bin/eval-skills.mjs --catalog <dir> --evals <dir> --report <file> (--token <file> | <repo>=<checkout>...)
//          [--state <dir> --record] [--only <slug,slug>] [--max <n>] [--all] [--bare | --source <dir>] [--config <factory.json>] [--api <base>]
//   --state   the state branch: its spend.jsonl counts against the month's cap; with --record this run's spend is added.
//   --source  a folder with <slug>.md, the company document (or its part) each skill was made from: grades only those skills,
//             on cases about the company's own rules, next to no skill and to the document itself. Kept apart in
//             house-cases.jsonl and house-results.jsonl: these grades say what a skill is worth, they do not gate it.
//   --all     grade again even when the last grade is recent. --bare: also answer without the skill, to see what it adds.
// Exit 0 done (also with skills below the bar), 1 when a grade failed or nothing could be read, 2 usage.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { readRows } from "../lib/catalog.mjs";
import { blobOf, dueSkills, EVAL_AGENTS, EVAL_FILES, EVAL_ROLES, evaluateSkill, HOUSE_FILES, loadEvalConfig, readEvals, renderEvals } from "../lib/evals.mjs";
import { modelRunner } from "../lib/model.mjs";
import { pastStop } from "../lib/budget.mjs";
import { monthSpend, priceReport, readJsonl } from "./nightly.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const USAGE = "usage: eval-skills.mjs --catalog <dir> --evals <dir> --report <file> (--token <file> | <repo>=<dir>...) [--state <dir> --record] [--only <slugs>] [--max <n>] [--all] [--bare | --source <dir>]";
const round = (n) => Math.round(n * 10000) / 10000;
/** Upper guess of one skill, to stop before the budget: eight turns of a 20k-character skill with thinking. */
const SKILL_USD = 0.2;

export const evalTemplates = () => Object.fromEntries(["cases", "verify", "cases-house", "verify-house", "answer", "judge"].map((n) => [n, readFileSync(join(ROOT, `prompts/eval-${n}.md`), "utf8")]));

export async function main(argv, { runner, fetchImpl = fetch, now = new Date() } = {}) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { catalog: { type: "string" }, evals: { type: "string" }, report: { type: "string" },
      token: { type: "string" }, state: { type: "string" }, record: { type: "boolean" }, only: { type: "string" }, max: { type: "string" }, all: { type: "boolean" },
      bare: { type: "boolean" }, source: { type: "string" }, config: { type: "string", default: join(ROOT, "config/factory.json") }, api: { type: "string", default: "https://api.github.com" } } });
  } catch (err) {
    console.error(`${err.message}\n${USAGE}`);
    return 2;
  }
  const { values: v, positionals } = parsed;
  const roots = new Map(positionals.map((p) => [p.slice(0, p.indexOf("=")), p.slice(p.indexOf("=") + 1)]));
  if (!v.catalog || !v.evals || !v.report || Boolean(v.token) === Boolean(roots.size) || positionals.some((p) => !/^[\w.-]+=.+/.test(p)) || (v.record && !v.state)) {
    console.error(USAGE);
    return 2;
  }
  const factory = JSON.parse(readFileSync(v.config, "utf8"));
  const cfg = { ...loadEvalConfig(factory.evals), ...(v.bare || v.source ? { arms: ["skill", "none"] } : {}) };
  const files = v.source ? HOUSE_FILES : EVAL_FILES;
  const sourceOf = (r) => (v.source && existsSync(join(v.source, `${r.slug}.md`)) ? readFileSync(join(v.source, `${r.slug}.md`), "utf8") : undefined);
  const max = v.max === undefined ? cfg.maxPerRun : Number(v.max);
  if (!Number.isInteger(max) || max < 0) throw new Error("--max: a whole number");
  const only = v.only ? new Set(v.only.split(",").map((s) => s.trim())) : null;
  const rows = readRows(v.catalog).filter((r) => r.status === "released" && r.source?.origin !== "repo" && r.card && (!only || only.has(r.slug))
    && (!v.source || sourceOf(r) !== undefined));
  const before = readEvals(v.evals, files);
  const due = dueSkills(rows, before.results, { now: now.getTime(), recheckDays: cfg.recheckDays, all: v.all,
    answerer: runner ? runner.models().agents[EVAL_AGENTS.answer].model : factory.models.drafter });
  const kept = new Map(before.cases.map((c) => [`${c.repo}|${c.slug}`, c.cases]));

  const capUsd = (factory.nightly?.capVnd ?? 0) / (factory.nightly?.vndPerUsd ?? 1);
  const left = capUsd && v.state ? capUsd - monthSpend(readJsonl(join(v.state, "spend.jsonl")), now) : Infinity;
  const budget = Math.max(0, Math.min(cfg.maxUsd, left));
  const prices = factory.nightly?.prices ?? {};
  const text = async (r) => {
    if (roots.size) {
      const f = join(roots.get(r.repo) ?? "", r.path);
      if (!roots.has(r.repo) || !existsSync(f)) throw new Error(`not in the checkouts given: ${r.path}`);
      return readFileSync(f, "utf8");
    }
    const res = await fetchImpl(`${v.api.replace(/\/+$/, "")}/repos/${factory.owner}/${r.repo}/git/blobs/${r.blob}`, { signal: AbortSignal.timeout(30000),
      headers: { Authorization: `Bearer ${readFileSync(v.token, "utf8").trim()}`, Accept: "application/vnd.github.raw", "X-GitHub-Api-Version": "2022-11-28" } });
    // 404: the catalog names a file version the repo no longer has (a stale catalog, fixed by the next sf_catalog run).
    if (res.status === 404) throw Object.assign(new Error("blob HTTP 404"), { blobMissing: true });
    if (!res.ok) throw new Error(`blob HTTP ${res.status}`);
    return res.text();
  };

  mkdirSync(v.evals, { recursive: true });
  const templates = evalTemplates();
  const work = mkdtempSync(join(tmpdir(), "sf-evals-"));
  const done = [];
  const failed = [];
  const missing = [];
  let stoppedBy = null;
  let backend = runner;
  const usd = () => (backend ? priceReport({ models: backend.models() }, prices) : 0);
  for (const r of due.slice(0, max)) {
    // Past SF_STOP_AT (lib/budget.mjs): the rest is graded on a later run.
    if (pastStop()) {
      stoppedBy = "time budget";
      break;
    }
    // A runner given by the caller is not billed to the factory, so its spend does not count.
    if (!runner && usd() + SKILL_USD > budget) {
      stoppedBy = `budget ${round(budget)} USD`;
      break;
    }
    try {
      const body = await text(r);
      if (blobOf(body) !== r.blob) throw new Error("the file is not the version the catalog describes");
      backend ??= modelRunner(factory.models, EVAL_ROLES);
      const source = sourceOf(r);
      // A skill that is the document itself has nothing lost to measure.
      const arms = source !== undefined && source !== body ? [...cfg.arms, "source"] : cfg.arms;
      const out = await evaluateSkill(backend, { slug: r.slug, text: body, card: r.card, description: r.description,
        department: factory.departments[r.department] ?? r.department, cases: kept.get(`${r.repo}|${r.slug}`), source }, { cfg: { ...cfg, arms }, templates, work });
      const date = now.toISOString();
      // Written after each skill: a run cut short keeps what it paid for.
      if (!kept.has(`${r.repo}|${r.slug}`)) appendFileSync(join(v.evals, files.cases), `${JSON.stringify({ repo: r.repo, slug: r.slug, date, model: out.result.judge, cases: out.cases })}\n`);
      const result = { date, repo: r.repo, ...out.result };
      appendFileSync(join(v.evals, files.results), `${JSON.stringify(result)}\n`);
      done.push({ ...result, answers: out.answers });
      console.log(`${result.pass ? "pass" : result.trusted ? "FAIL" : "UNSURE"} ${r.slug}: ${result.score} (swapped ${result.swapped}${result.bare === null ? "" : `, bare ${result.bare}`}${result.source === undefined ? "" : `, source ${result.source}`}, unsafe ${result.unsafe})`);
    } catch (err) {
      // Not this run's failure, nor the skill's: a warning with the list (pm, t38638e 15/12), and the run goes on.
      if (err.blobMissing) {
        missing.push({ id: r.id, slug: r.slug, repo: r.repo });
        continue;
      }
      failed.push({ id: r.id, why: String(err.message).slice(0, 240) });
      console.log(`ERROR ${r.slug}: ${failed.at(-1).why}`);
      if (/stopped earlier|RESOURCE_EXHAUSTED|spend_limit|insufficient_quota|HTTP 40[123]/.test(err.message)) {
        stoppedBy = "model API refused the run";
        break;
      }
    }
  }
  const all = readEvals(v.evals).results;
  if (all.length && !v.source) writeFileSync(join(v.evals, EVAL_FILES.markdown), renderEvals(all, { date: now.toISOString().slice(0, 10), cfg }));
  const spent = round(usd());
  if (v.record && !runner && spent > 0) appendFileSync(join(v.state, "spend.jsonl"), `${JSON.stringify({ date: now.toISOString(), usd: spent, source: "sf_evals" })}\n`);
  const below = done.filter((d) => !d.pass).map((d) => d.slug);
  mkdirSync(dirname(resolve(v.report)), { recursive: true });
  writeFileSync(v.report, `${JSON.stringify({ date: now.toISOString(), skills: rows.length, due: due.length, graded: done.length, below, failed, missing, stoppedBy,
    usd: runner ? null : spent, models: backend?.models() ?? null, results: done }, null, 2)}\n`);
  console.log(`evals: ${rows.length} factory skills, ${due.length} due, ${done.length} graded, ${below.length} below the bar, ${failed.length} failed${runner ? "" : `, ${spent} USD`}${stoppedBy ? `; stopped: ${stoppedBy}` : ""}`);
  if (!v.source) for (const s of below) console.log(`WARNING ${s}: below the bar, fix it or take it back with sf_revert`);
  if (missing.length) {
    console.log(`WARNING ${missing.length} skills of the catalog not found in their repo (blob HTTP 404), run sf_catalog again: ${missing.map((m) => `${m.repo}/${m.slug}`).join(", ")}`);
  }
  return failed.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (err) => {
    console.error(`eval-skills: ${err.message}`);
    process.exitCode = 1;
  });
}
