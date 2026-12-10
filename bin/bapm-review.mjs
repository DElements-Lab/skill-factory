#!/usr/bin/env node
// The BA/PM review step of sf_nightly (docs/skill-review.md, M2): reviews every row of the company catalog by the rule
// criteria of config/review-criteria.json (0 USD) and writes the verdicts into the catalog itself: the `review` field of
// catalog/catalog.jsonl, a review column and section in CATALOG.md, catalog/review-report.json, and the pairs of
// released skills to merge in catalog/merge-queue.json (sf_evolve, M5).
// The SKILL.md texts are read from GitHub by the blob each row names (the exact version the catalog describes), the open
// issues of each repo once; with no token, the criteria that need them are `unknown`.
// Usage: node bin/bapm-review.mjs --catalog <dir> [--token <file>] [--config <factory.json>] [--criteria <json>]
//          [--api <base>] [--now <iso>]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { CATALOG_FILES, duplicatePairs, readRows, renderMarkdown } from "../lib/catalog.mjs";
import { loadCriteria, MERGE_QUEUE, REVIEW_REPORT, reviewCatalog } from "../lib/bapm.mjs";
import { readGraph } from "../lib/graph.mjs";
import { loadRules } from "../lib/checks.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const USAGE = "usage: bapm-review.mjs --catalog <dir> [--token <file>] [--config <factory.json>] [--criteria <json>] [--api <base>] [--now <iso>]";
const CONCURRENCY = 8;
const TIMEOUT_MS = 30000;

/** GitHub GET with the read token; null on any failure (the caller counts it as unread). */
function githubGet({ api, token, fetchImpl }) {
  return async (path, accept) => {
    try {
      const res = await fetchImpl(`${api}${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: accept, "X-GitHub-Api-Version": "2022-11-28" },
        signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) return { error: `HTTP ${res.status}` };
      return { body: accept.endsWith("raw") ? await res.text() : await res.json() };
    } catch (err) {
      return { error: err.message };
    }
  };
}

async function inBatches(items, fn) {
  for (let i = 0; i < items.length; i += CONCURRENCY) await Promise.all(items.slice(i, i + CONCURRENCY).map(fn));
}

export async function main(argv, { fetchImpl = fetch, now = new Date() } = {}) {
  const { values } = parseArgs({ args: argv, options: {
    catalog: { type: "string" }, token: { type: "string" }, api: { type: "string", default: "https://api.github.com" },
    config: { type: "string", default: join(ROOT, "config/factory.json") }, criteria: { type: "string", default: join(ROOT, "config/review-criteria.json") },
    now: { type: "string" } } });
  if (!values.catalog) {
    console.error(USAGE);
    return 2;
  }
  const at = values.now ? new Date(values.now) : now;
  const factory = JSON.parse(readFileSync(values.config, "utf8"));
  const criteria = loadCriteria(readFileSync(values.criteria, "utf8"));
  const rules = loadRules(readFileSync(resolve(dirname(values.config), "..", factory.rulesFile ?? "config/rules.tsv"), "utf8"));
  const rows = readRows(values.catalog);
  if (!rows.length) throw new Error(`no catalog rows in ${values.catalog}`);
  const graph = readGraph(values.catalog);

  // Call targets of each skill, from the catalog graph.
  const calls = new Map();
  const byArtefact = new Map();
  for (const e of graph.edges) if (e.kind === "calls") byArtefact.set(e.from, [...(byArtefact.get(e.from) ?? []), e.to]);
  const artefacts = new Set(graph.nodes.filter((n) => n.kind === "artefact").map((n) => n.id));
  for (const r of rows) if (artefacts.has(`artefact:${r.id}`)) calls.set(r.id, byArtefact.get(`artefact:${r.id}`) ?? []);

  // Texts by blob and open issues per repo, with the read token.
  const texts = new Map();
  const issues = new Map();
  const failures = [];
  if (values.token) {
    const get = githubGet({ api: values.api.replace(/\/+$/, ""), token: readFileSync(values.token, "utf8").trim(), fetchImpl });
    await inBatches(rows, async (r) => {
      const res = await get(`/repos/${factory.owner}/${r.repo}/git/blobs/${r.blob}`, "application/vnd.github.raw");
      if (res.error) failures.push(`${r.id}: ${res.error}`);
      texts.set(r.id, res.body ?? null);
    });
    for (const repo of [...new Set(rows.map((r) => r.repo))]) {
      const res = await get(`/repos/${factory.owner}/${repo}/issues?state=open&per_page=100`, "application/vnd.github+json");
      if (res.error || !Array.isArray(res.body)) failures.push(`${repo} issues: ${res.error ?? "not a list"}`);
      else issues.set(repo, res.body.filter((i) => !i.pull_request).map((i) => ({ title: i.title, labels: (i.labels ?? []).map((l) => l.name ?? l) })));
    }
  }

  const duplicates = duplicatePairs(rows);
  const { rows: reviewed, report, lines, merge } = reviewCatalog(rows, { criteria, now: at, texts, calls, issues, rules, duplicates });
  report.unread = failures;
  const catReportFile = join(values.catalog, CATALOG_FILES.report);
  const cat = existsSync(catReportFile) ? JSON.parse(readFileSync(catReportFile, "utf8")) : {};
  writeFileSync(join(values.catalog, CATALOG_FILES.rows), reviewed.map((r) => `${JSON.stringify(r)}\n`).join(""));
  writeFileSync(join(values.catalog, CATALOG_FILES.markdown), renderMarkdown(reviewed, { date: cat.date ?? report.date, owner: factory.owner,
    departments: factory.departments, missing: cat.missing ?? [], carried: cat.carried ?? [], duplicates, reviewLines: lines }));
  writeFileSync(join(values.catalog, REVIEW_REPORT), `${JSON.stringify(report, null, 2)}\n`);
  // Pairs found before keep their first date, so sf_evolve sees how long one has waited.
  const queueFile = join(values.catalog, MERGE_QUEUE);
  const before = existsSync(queueFile) ? JSON.parse(readFileSync(queueFile, "utf8")).merge ?? [] : [];
  const since = new Map(before.map((m) => [`${m.a}|${m.b}`, m.since]));
  writeFileSync(queueFile, `${JSON.stringify({ about: "Pairs of released skills for sf_evolve merge (M5); written by bin/bapm-review.mjs, nothing is removed here.",
    merge: merge.map((m) => ({ ...m, since: since.get(`${m.a}|${m.b}`) ?? m.since })) }, null, 2)}\n`);

  console.log(`review: ${report.rows} skills, ${report.textsRead} texts read; ${report.verdicts.pass} pass, ${report.verdicts.warn} warn, ${report.verdicts.fail} fail`);
  for (const [id, c] of Object.entries(report.perCriterion)) console.log(`  ${id} (${c.gate}): ${c.pass} pass, ${c.fail} fail, ${c.unknown} unknown`);
  console.log(`  merge queue for sf_evolve: ${merge.length}`);
  for (const p of report.duplicates) console.log(`  duplicate ${p.a} ~ ${p.b} (${p.why}): ${p.proposal}`);
  for (const f of failures.slice(0, 10)) console.log(`WARNING not read: ${f}`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (err) => {
    console.error(`bapm-review: ${err.message}`);
    process.exitCode = 1;
  });
}
