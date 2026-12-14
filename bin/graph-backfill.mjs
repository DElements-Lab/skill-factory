#!/usr/bin/env node
// sf_graph_backfill, structure part (SKILL-FACTORY.md §3.3.4, K4): the structure graph of skills and tools that are
// already released, read from local checkouts, with K3's blob check against an earlier graph. Extractor 1 and the tool
// extractor only: no model is called, nothing is pushed. The cards part (a model, batches of 20 skills) is not in this
// version; the report says so.
// Usage:
//   node bin/graph-backfill.mjs --out <dir> [--graph <earlier graph dir>] [--vocab <file>] <label>=<dir> [<label>=<dir> ...]
//     Builds as `graph.mjs build` does (buildGraph: an artefact whose blob did not change is reused from --graph) and
//     writes nodes.jsonl, edges.jsonl, cards.jsonl, extractors.json and backfill-report.json into <out>.
//     With --graph: every artefact of that graph under a given label whose blob differs from the one in the checkout, or
//     whose file is gone, is rebuilt or removed, and listed as a WARNING line (on stdout and in the report).
// Exit: 0 done (warnings included), 1 error, 2 usage.
import { existsSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { artefactsIn, buildGraph, graphCounts, loadVocab, readGraph, staleArtefacts, writeGraph } from "../lib/graph.mjs";

const USAGE = "usage: graph-backfill.mjs --out <dir> [--graph <dir>] [--vocab <file>] <label>=<dir>...";
const REPORT_FILE = "backfill-report.json";
const EMPTY = { nodes: [], edges: [], cards: [], extractors: {} };

const warning = (s) => (s.why === "gone"
  ? `WARNING ${s.where}: in the earlier graph (blob ${s.was}), gone from the checkout: removed`
  : `WARNING ${s.where}: blob ${s.was} in the earlier graph, ${s.now} in the checkout: rebuilt`);

function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { out: { type: "string" }, graph: { type: "string" }, vocab: { type: "string" } },
  });
  const matched = positionals.map((p) => p.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)=(.+)$/));
  if (!values.out || !matched.length || matched.some((m) => !m)) return usage();
  const roots = matched.map(([, label, dir]) => ({ label, dir: resolve(dir) }));
  const labels = roots.map((r) => r.label);
  if (new Set(labels).size !== labels.length) return usage("a label is given twice");
  for (const r of roots) if (!existsSync(r.dir)) throw new Error(`${r.label}: no directory ${r.dir}`);
  if (values.graph !== undefined && !existsSync(values.graph)) throw new Error(`--graph: no directory ${values.graph}`);
  const vocab = loadVocab(values.vocab ? resolve(values.vocab) : undefined);

  const prev = values.graph === undefined ? EMPTY : readGraph(values.graph);
  const { skills, tools } = artefactsIn(roots);
  const stale = staleArtefacts(prev, [...skills, ...tools], labels);
  const { graph, stats } = buildGraph(prev, skills, labels, vocab, tools);
  writeGraph(values.out, graph);

  const artefacts = graph.nodes.filter((n) => n.kind === "artefact").length;
  const report = {
    part: "structure",
    model: "none",
    pushed: false,
    earlierGraph: values.graph !== undefined,
    extractors: graph.extractors,
    labels: graphCounts(graph, labels),
    total: { artefacts, nodes: graph.nodes.length, edges: graph.edges.length },
    artefacts: { rebuilt: stats.extracted, reused: stats.reused, removed: stats.removed, kept: stats.kept, dropped: stats.dropped },
    stale,
    warnings: stale.map(warning),
    cards: { done: false, why: "the cards part of K4 (a model, batches of 20 skills) is not in this version" },
  };
  writeFileSync(join(values.out, REPORT_FILE), `${JSON.stringify(report, null, 2)}\n`);

  console.log(`graph-backfill: ${artefacts} artefacts, ${graph.nodes.length} nodes, ${graph.edges.length} edges ` +
    `(rebuilt ${stats.extracted}, reused ${stats.reused}, removed ${stats.removed}, kept ${stats.kept}, dropped ${stats.dropped})`);
  for (const [label, c] of Object.entries(report.labels)) {
    console.log(`  ${label}: ${c.skills} skills, ${c.tools} tools, ${c.nodes} nodes, ${c.edges} edges`);
  }
  for (const line of report.warnings) console.log(line);
  console.log("cards: not done (structure part only, no model called)");
  return 0;
}

function usage(why) {
  console.error(why ? `${why}\n${USAGE}` : USAGE);
  return 2;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  console.error(`graph-backfill: ${e.message}`);
  process.exitCode = 1;
}
