#!/usr/bin/env node
// Measures the duplicate thresholds on real skill repos (question rq1 of config/review-criteria.json; layer 1c gate):
// every pair of skills gets the layer 1c structure score, the TF-IDF description score and the catalog neighbour
// score ((2 description + structure) / 3). Pairs with the same file (blob) or the same normalised name are the known
// duplicates; every other pair counts as distinct. Prints precision and recall per threshold, and the closest pairs
// that are not known duplicates (to read by hand: a function duplicate under another name, or a false alarm).
// No model, no network: run it on local checkouts.
// Usage: node bin/dedup-measure.mjs [--out <file.md>] [--json <file.json>] <repo>=<dir>...
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { descriptionScorer, normName } from "../lib/dedup.mjs";
import { extractStructure, loadVocab, rankByStructure, structureIndex, subgraphOf } from "../lib/graph.mjs";
import { skillsOfRepo } from "../lib/catalog.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const round = (x) => Math.round(x * 1000) / 1000;
const GRID = [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
const COMBINED = [0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9];

/**
 * Every pair (a before b) of the skills with its scores and its label.
 * @param {{ name: string, description: string, blob: string, where: string, text: string }[]} skills
 * @returns {{ a: string, b: string, structure: number, description: number, combined: number, known: "same file"|"same name"|null }[]}
 */
export function pairScores(skills, vocab) {
  const describe = descriptionScorer(skills);
  const subs = skills.map((s) => subgraphOf(extractStructure(s.text, { where: s.where, blob: null, vocab })));
  const index = structureIndex(subs);
  const pairs = [];
  skills.forEach((a, i) => {
    const structure = new Map(rankByStructure(subs[i], index).map((n) => [n.where, n.score]));
    for (let j = i + 1; j < skills.length; j++) {
      const b = skills[j];
      const same = a.blob === b.blob;
      const s = same ? 1 : structure.get(b.where) ?? 0;
      const d = same ? 1 : describe(a, b);
      const known = same ? "same file" : normName(a.name) === normName(b.name) ? "same name" : null;
      pairs.push({ a: a.where, b: b.where, structure: s, description: d, combined: round((2 * d + s) / 3), known });
    }
  });
  return pairs;
}

/** Precision and recall of a test over the pairs; `positive` says which known pairs count as duplicates. */
export function score(pairs, test, positive = (p) => p.known !== null) {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  for (const p of pairs) {
    const hit = test(p);
    if (positive(p)) hit ? tp++ : fn++;
    else if (p.known === null && hit) fp++;
  }
  return { tp, fp, fn, precision: tp + fp ? round(tp / (tp + fp)) : null, recall: tp + fn ? round(tp / (tp + fn)) : null };
}

/** The tables: layer 1c gate (structure and description both at or above), the catalog neighbour score alone. */
export function sweep(pairs) {
  const renamed = (p) => p.known === "same name"; // same name, another file: the case wording and structure must catch
  const gate = [];
  for (const s of GRID) for (const f of GRID) {
    const test = (p) => p.structure >= s && p.description >= f;
    gate.push({ structureAt: s, functionAt: f, all: score(pairs, test), sameName: score(pairs, test, renamed) });
  }
  const combined = COMBINED.map((t) => {
    const test = (p) => p.combined >= t;
    return { at: t, all: score(pairs, test), sameName: score(pairs, test, renamed) };
  });
  return { gate, combined };
}

const cell = (r) => `${r.tp}/${r.tp + r.fn} · FP ${r.fp} · P ${r.precision ?? "-"} R ${r.recall ?? "-"}`;

export function renderMeasure(pairs, { skills, repos, date }) {
  const { gate, combined } = sweep(pairs);
  const known = pairs.filter((p) => p.known);
  const lines = [`# Duplicate thresholds (bin/dedup-measure.mjs, ${date})`, ``,
    `${skills} skills in ${repos} repos, ${pairs.length} pairs; known duplicates: ${known.length} `
    + `(${known.filter((p) => p.known === "same file").length} same file, ${known.filter((p) => p.known === "same name").length} same name with another file).`,
    `Cell: caught/known · FP (distinct pairs flagged) · precision · recall. "same name" columns count only the`,
    `same-name pairs with different files, the ones layer 1b's blob test cannot see.`, ``,
    `## Layer 1c gate: structure >= structureAt and description >= functionAt`, ``,
    `| structureAt | functionAt | all known | same name only |`, `|---:|---:|---|---|`,
    ...gate.map((g) => `| ${g.structureAt} | ${g.functionAt} | ${cell(g.all)} | ${cell(g.sameName)} |`), ``,
    `## Catalog neighbour score (2 description + structure) / 3 (rq1, not_duplicate)`, ``,
    `| at | all known | same name only |`, `|---:|---|---|`,
    ...combined.map((c) => `| ${c.at} | ${cell(c.all)} | ${cell(c.sameName)} |`), ``,
    `## Closest pairs that are not known duplicates (read by hand)`, ``,
    `| a | b | structure | description | combined |`, `|---|---|---:|---:|---:|`,
    ...pairs.filter((p) => !p.known).sort((x, y) => y.combined - x.combined).slice(0, 20)
      .map((p) => `| ${p.a} | ${p.b} | ${p.structure} | ${p.description} | ${p.combined} |`), ``,
    `## Known duplicates with their scores`, ``, `| a | b | why | structure | description | combined |`, `|---|---|---|---:|---:|---:|`,
    ...known.sort((x, y) => x.combined - y.combined).map((p) => `| ${p.a} | ${p.b} | ${p.known} | ${p.structure} | ${p.description} | ${p.combined} |`)];
  return `${lines.join("\n")}\n`;
}

export function main(argv, { now = new Date() } = {}) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { out: { type: "string" }, json: { type: "string" } } });
  const matched = positionals.map((p) => p.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)=(.+)$/));
  if (!matched.length || matched.some((m) => !m)) {
    console.error("usage: dedup-measure.mjs [--out <file.md>] [--json <file.json>] <repo>=<dir>...");
    return 2;
  }
  const cfg = JSON.parse(readFileSync(join(ROOT, "config/catalog.json"), "utf8"));
  const skills = matched.flatMap(([, repo, dir]) => skillsOfRepo(resolve(dir), repo, cfg.dotDirs));
  const pairs = pairScores(skills, loadVocab());
  const md = renderMeasure(pairs, { skills: skills.length, repos: matched.length, date: now.toISOString() });
  if (values.out) writeFileSync(values.out, md);
  else process.stdout.write(md);
  if (values.json) writeFileSync(values.json, `${JSON.stringify({ skills: skills.length, pairs: pairs.filter((p) => p.known || p.combined >= 0.4) }, null, 1)}\n`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
