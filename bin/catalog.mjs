#!/usr/bin/env node
// sf_catalog (user's choices ha11-ha14 of 11/12): the company catalog from checkouts of every skill repo in
// config/catalog.json. One row per SKILL.md (lib/catalog.mjs), the structure graph of those skills (lib/graph.mjs
// buildGraph: an unchanged blob is reused from --prev), function cards from the model for skills whose blob has no card
// yet (batches, capped in USD), the closest neighbours of each skill, then catalog.jsonl, CATALOG.md, nodes.jsonl,
// edges.jsonl, cards.jsonl, extractors.json and catalog-report.json in --out. Nothing is pushed here: bin/cloud-catalog.sh
// copies --out into the state branch.
// Usage:
//   node bin/catalog.mjs --out <dir> [--prev <dir>] [--state <dir> [--record]] [--cards model|none] [--max-usd <n>]
//     [--missing <repo,repo>] [--config config/factory.json] [--catalog config/catalog.json] <repo>=<dir> ...
//   --prev: the earlier catalog/ (state branch); its cards are reused by blob, rows of repos not given are carried over.
//   --state: the state branch checkout, for the month's spend (spend.jsonl); --record appends this run's spend there.
//   --missing: repos of the config the caller could not read (listed in the report and CATALOG.md).
// Exit: 0 done (a card the model did not give is a WARNING, retried next run), 1 error, 2 usage.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  CATALOG_CARD_PROMPT, CATALOG_FILES, cardFields, cardPrompt, catalogCard, departmentOf, duplicatePairs, loadCatalogConfig,
  neighboursOf, parseCards, provenanceOf, publicRow, readRows, renderMarkdown, skillsOfRepo, slugOf, supersede, versionOf,
} from "../lib/catalog.mjs";
import { buildGraph, checkCard, graphCounts, loadVocab, readGraph, writeGraph } from "../lib/graph.mjs";
import { modelRunner } from "../lib/model.mjs";
import { loadRoutes } from "../lib/route.mjs";
import { monthSpend, readJsonl } from "./nightly.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const USAGE = "usage: catalog.mjs --out <dir> [--prev <dir>] [--state <dir> [--record]] [--cards model|none] [--max-usd <n>] [--missing <a,b>] [--config <factory.json>] [--catalog <catalog.json>] <repo>=<dir>...";
const AGENT = "catalog_carder";
const EMPTY = { nodes: [], edges: [], cards: [], extractors: {} };
const round = (x) => Math.round(x * 10000) / 10000;

const git = (dir, ...args) => {
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
};

/** Commit, last change and first release tag holding it, per file; nulls outside a git checkout. */
function gitMeta(dir, prefix) {
  const head = existsSync(join(dir, ".git")) ? git(dir, "rev-parse", "HEAD") : null;
  return {
    commit: head,
    file(path) {
      if (!head) return { date: null, tag: null };
      const [last, date] = (git(dir, "log", "-1", "--format=%H %cI", "--", path) ?? "").split(" ");
      const tag = last ? (git(dir, "tag", "--contains", last, "--list", `${prefix}*`, "--sort=v:refname") ?? "").split("\n")[0] || null : null;
      return { date: date || null, tag };
    },
  };
}

/** USD of the model usage, at factory.json nightly.prices (a model not listed at the dearest one). */
export function usdOf(models, prices) {
  const dearest = Object.values(prices).reduce((m, p) => (p.in + p.out > m.in + m.out ? p : m), { in: 0, out: 0 });
  return Object.values(models.agents ?? {}).reduce((s, a) => {
    const p = prices[a.model] ?? dearest;
    return s + (a.usage.input * p.in + a.usage.output * p.out) / 1e6;
  }, 0);
}

/** A rough upper estimate of one batch, to stop before the cap rather than after: 3 characters a token, 600 tokens out a skill and 8000 of thinking. */
const estimate = (prompt, n, price) => ((prompt.length / 3) * price.in + (n * 600 + 8000) * price.out) / 1e6;

async function makeCards(todo, { factory, cfg, vocab, budget, runner }) {
  const out = new Map();
  const result = { made: 0, failed: [], usd: 0, model: null, stoppedBy: null, calls: 0 };
  if (!todo.length) return { cards: out, ...result };
  const role = cfg.cards.role;
  const model = factory.models[role];
  result.model = model;
  const prices = factory.nightly?.prices ?? {};
  const price = prices[model] ?? Object.values(prices).reduce((m, p) => (p.in + p.out > m.in + m.out ? p : m), { in: 0, out: 0 });
  const backend = runner ?? modelRunner(factory.models, [[AGENT, role]]);
  const work = mkdtempSync(join(tmpdir(), "sf-catalog-"));
  for (let i = 0; i < todo.length; i += cfg.cards.batch) {
    const batch = todo.slice(i, i + cfg.cards.batch).map((r, j) => ({ key: `s${String(j + 1).padStart(2, "0")}`, where: r.id, text: r.text, row: r }));
    const prompt = cardPrompt(batch, vocab, cfg.cards.maxChars);
    const spent = usdOf(backend.models(), prices);
    if (spent + estimate(prompt, batch.length, price) > budget) {
      result.stoppedBy = `budget ${round(budget)} USD: ${round(spent)} spent, the next batch could pass it`;
      result.failed.push(...todo.slice(i).map((r) => ({ id: r.id, why: "not sent: budget" })));
      break;
    }
    const file = join(work, `batch-${i}.txt`);
    writeFileSync(file, prompt);
    let reply;
    try {
      result.calls++;
      reply = (await backend.agentTurn({ agent: AGENT, sessionKey: `catalog-${i}`, messageFile: file })).text ?? "";
    } catch (err) {
      result.failed.push(...batch.map((s) => ({ id: s.where, why: `model: ${String(err.message).slice(0, 160)}` })));
      if (/stopped earlier|RESOURCE_EXHAUSTED|spend_limit|insufficient_quota/.test(err.message)) {
        result.stoppedBy = "model API spend limit";
        result.failed.push(...todo.slice(i + cfg.cards.batch).map((r) => ({ id: r.id, why: "not sent: spend limit" })));
        break;
      }
      continue;
    }
    const parsed = parseCards(reply, batch, vocab);
    for (const s of batch) {
      const p = parsed.get(s.key);
      if (!p?.card) {
        result.failed.push({ id: s.where, why: (p?.dropped ?? ["no card"]).join("; ").slice(0, 160) });
        continue;
      }
      const card = catalogCard(s.row, p.card, model, factory.owner);
      const errors = checkCard(card, vocab);
      if (errors.length) result.failed.push({ id: s.where, why: `card: ${errors.join(", ").slice(0, 160)}` });
      else out.set(s.row.blob, card), result.made++;
    }
  }
  result.usd = round(usdOf(backend.models(), prices));
  return { cards: out, ...result };
}

export async function main(argv, { runner, now = new Date() } = {}) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      out: { type: "string" }, prev: { type: "string" }, state: { type: "string" }, record: { type: "boolean" },
      cards: { type: "string", default: "none" }, "max-usd": { type: "string" }, missing: { type: "string", default: "" },
      config: { type: "string", default: join(ROOT, "config/factory.json") }, catalog: { type: "string", default: join(ROOT, "config/catalog.json") },
    },
  });
  const matched = positionals.map((p) => p.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)=(.+)$/));
  if (!values.out || !matched.length || matched.some((m) => !m) || !["model", "none"].includes(values.cards) || (values.record && !values.state)) {
    console.error(USAGE);
    return 2;
  }
  const factory = JSON.parse(readFileSync(values.config, "utf8"));
  const cfg = loadCatalogConfig(readFileSync(values.catalog, "utf8"), factory.departments);
  const vocab = loadVocab();
  const table = loadRoutes(readFileSync(resolve(dirname(values.config), "..", factory.routingFile ?? "config/routing.tsv"), "utf8"));
  const routes = { departments: factory.departments, table };
  const byRepo = new Map(cfg.repos.map((r) => [r.repo, r]));
  const roots = matched.map(([, repo, dir]) => ({ repo, dir: resolve(dir) }));
  for (const r of roots) {
    if (!byRepo.has(r.repo)) throw new Error(`${r.repo}: not in config/catalog.json repos`);
    if (!existsSync(r.dir)) throw new Error(`${r.repo}: no directory ${r.dir}`);
  }
  const given = new Set(roots.map((r) => r.repo));
  if (given.size !== roots.length) throw new Error("a repo is given twice");
  const missing = [...new Set(values.missing.split(",").map((s) => s.trim()).filter(Boolean))];

  // Rows of the repos read now.
  const skills = [];
  const rows = [];
  for (const { repo, dir } of roots) {
    const rc = byRepo.get(repo);
    const meta = gitMeta(dir, rc.tagPrefix ?? factory.tagPrefix ?? "skills/v");
    for (const s of skillsOfRepo(dir, repo, cfg.dotDirs)) {
      const path = s.where.slice(repo.length + 1);
      const { date, tag } = meta.file(path);
      const provFile = join(dir, dirname(path), "PROVENANCE.md");
      const prov = provenanceOf(existsSync(provFile) ? readFileSync(provFile, "utf8") : null);
      skills.push(s);
      rows.push({ id: s.where, slug: slugOf(s.name, s.where), name: s.name, ...departmentOf({ path, text: s.text }, rc, routes, cfg.maxLabels),
        repo, path, blob: s.blob, commit: meta.commit, version: versionOf(s.text, s.blob), tag, description: s.description,
        card: null, neighbours: [], source: { origin: prov?.origin ?? "repo", repo: `${factory.owner}/${repo}`, ...(prov?.text ? { text: prov.text } : {}) },
        date, status: rc.status, review: null, text: s.text });
    }
  }
  // Rows of repos of the config not read this run (no access, a failed clone): the earlier run's, unchanged.
  const prevRows = readRows(values.prev);
  const carriedRows = prevRows.filter((r) => byRepo.has(r.repo) && !given.has(r.repo))
    .map(({ supersededBy, ...r }) => ({ ...r, status: byRepo.get(r.repo).status, text: "" })); // superseded again below if still a copy
  // The BA/PM review (bin/bapm-review.mjs, sf_nightly) of a file that did not change stays until the next review.
  const prevById = new Map(prevRows.map((r) => [r.id, r]));
  for (const r of rows) if (prevById.get(r.id)?.blob === r.blob) r.review = prevById.get(r.id).review ?? null;
  const carried = [...new Set(carriedRows.map((r) => r.repo))].sort();
  const all = [...rows, ...carriedRows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  // Cards: an earlier catalog card of the same blob is reused; the rest go to the model when --cards model.
  const prev = values.prev && existsSync(values.prev) ? readGraph(values.prev) : EMPTY;
  const prevCards = new Map(prev.cards.filter((c) => c.extraction?.prompt === CATALOG_CARD_PROMPT).map((c) => [c.extraction.blob, c]));
  const todo = rows.filter((r) => !prevCards.has(r.blob));
  const capUsd = (factory.nightly?.capVnd ?? 0) / (factory.nightly?.vndPerUsd ?? 1);
  const monthUsd = values.state ? monthSpend(readJsonl(join(values.state, "spend.jsonl")), now) : 0;
  const maxUsd = values["max-usd"] !== undefined ? Number(values["max-usd"]) : cfg.cards.maxUsd;
  if (!Number.isFinite(maxUsd) || maxUsd < 0) throw new Error("--max-usd: a number from 0");
  const budget = Math.max(0, Math.min(maxUsd, capUsd ? capUsd - monthUsd : maxUsd));
  const made = values.cards === "model"
    ? await makeCards(todo, { factory, cfg, vocab, budget, runner })
    : { cards: new Map(), made: 0, failed: todo.map((r) => ({ id: r.id, why: "cards none" })), usd: 0, model: null, stoppedBy: "cards none", calls: 0 };
  const cards = [];
  for (const r of all) {
    const fresh = made.cards.get(r.blob);
    const old = prevCards.get(r.blob);
    const card = fresh ?? (old ? catalogCard(r, old, old.extraction.model, factory.owner) : null);
    r.card = cardFields(card) ?? (r.text ? null : r.card ?? null);
    if (card && !cards.some((c) => c.extraction.blob === card.extraction.blob && c.slug === card.slug)) cards.push(card);
  }

  // Structure graph of the skills read now (artefacts of carried repos are kept from --prev), then neighbours.
  const { graph, stats } = buildGraph(prev, skills, [...given], vocab);
  graph.cards = cards;
  const near = neighboursOf(all, vocab, cfg.neighbours);
  for (const r of all) r.neighbours = near.get(r.id);
  const duplicates = duplicatePairs(all);
  supersede(all, duplicates);

  writeGraph(values.out, graph);
  const date = now.toISOString();
  writeFileSync(join(values.out, CATALOG_FILES.rows), all.map((r) => `${JSON.stringify(publicRow(r))}\n`).join(""));
  writeFileSync(join(values.out, CATALOG_FILES.markdown), renderMarkdown(all, { date, owner: factory.owner, departments: factory.departments, missing, carried, duplicates }));
  const perRepo = Object.fromEntries(cfg.repos.map((rc) => [rc.repo, { status: rc.status, read: given.has(rc.repo),
    skills: all.filter((r) => r.repo === rc.repo).length, commit: roots.some((x) => x.repo === rc.repo) ? rows.find((r) => r.repo === rc.repo)?.commit ?? null : null }]));
  const perDepartment = {};
  for (const r of all) perDepartment[r.department] = (perDepartment[r.department] ?? 0) + 1;
  const report = {
    date, total: all.length, read: [...given].sort(), missing, carried, repos: perRepo, departments: perDepartment,
    withCard: all.filter((r) => r.card).length,
    cards: { mode: values.cards, reused: rows.length - todo.length, asked: todo.length, made: made.made, failed: made.failed, calls: made.calls,
      model: made.model, usd: made.usd, budgetUsd: round(budget), monthUsdBefore: round(monthUsd), stoppedBy: made.stoppedBy },
    duplicates: duplicates.length,
    superseded: all.filter((r) => r.status === "superseded").length,
    graph: { counts: graphCounts(graph, [...given]), rebuilt: stats.extracted, reused: stats.reused, removed: stats.removed, kept: stats.kept, dropped: stats.dropped },
  };
  writeFileSync(join(values.out, CATALOG_FILES.report), `${JSON.stringify(report, null, 2)}\n`);
  if (values.record && made.usd > 0) appendFileSync(join(values.state, "spend.jsonl"), `${JSON.stringify({ date, usd: made.usd, source: "sf_catalog" })}\n`);

  console.log(`catalog: ${all.length} skills from ${given.size} repos read${carried.length ? ` + ${carried.join(",")} carried over` : ""}; ` +
    `${report.withCard} with a card (reused ${report.cards.reused}, made ${made.made}, ${made.usd} USD, ${made.calls} calls); ${duplicates.length} same-file or same-name pairs, ${report.superseded} old copies superseded`);
  for (const [repo, c] of Object.entries(perRepo)) console.log(`  ${repo}: ${c.skills} skills, ${c.status}${c.read ? "" : ", not read"}`);
  for (const [d, n] of Object.entries(perDepartment)) console.log(`  department ${d}: ${n}`);
  for (const m of missing) console.log(`WARNING ${m}: not readable this run`);
  if (made.failed.length && values.cards === "model") console.log(`WARNING ${made.failed.length} skills without a new card: ${made.failed.slice(0, 5).map((f) => `${f.id} (${f.why})`).join("; ")}`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (err) => {
    console.error(`catalog: ${err.message}`);
    process.exitCode = 1;
  });
}
