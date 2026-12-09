#!/usr/bin/env node
// The structure graph of skills (SKILL-FACTORY.md §3.3, extractor 1; no model).
// Usage:
//   node bin/graph.mjs build --out <graph dir> <label>=<dir> [<label>=<dir> ...] [--vocab <file>]
//     Step `graph`: reads every SKILL.md under each <dir> (as skillsInDir does for the dedup corpus) and writes
//     nodes.jsonl, edges.jsonl, cards.jsonl, extractors.json into <graph dir>, keeping what an earlier run wrote there
//     for other labels and reusing artefacts whose blob did not change.
//   node bin/graph.mjs near --graph <graph dir> [--top <n>] [--vocab <file>] <SKILL.md> [<SKILL.md> ...]
//     Layer 1c by hand (and for K5's threshold measurements): the closest skills of the graph by structure, with why.
// Exit: 0 done, 1 error, 2 usage.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { skillsInDir } from "../lib/dedup.mjs";
import { buildGraph, extractStructure, loadVocab, rankByStructure, readGraph, structureIndex, subgraphOf, subgraphsOf, writeGraph } from "../lib/graph.mjs";

const USAGE = "usage: graph.mjs build --out <dir> <label>=<dir>... | graph.mjs near --graph <dir> [--top <n>] <SKILL.md>...";

function main(argv) {
  const [command, ...rest] = argv;
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: { out: { type: "string" }, graph: { type: "string" }, top: { type: "string" }, vocab: { type: "string" } },
  });
  const vocab = loadVocab(values.vocab ? resolve(values.vocab) : undefined);

  if (command === "build") {
    const roots = positionals.map((p) => p.match(/^([a-z0-9][a-z0-9._-]*)=(.+)$/));
    if (!values.out || !roots.length || roots.some((m) => !m)) return usage();
    const labels = roots.map((m) => m[1]);
    if (new Set(labels).size !== labels.length) return usage("a label is given twice");
    const skills = roots.flatMap((m) => skillsInDir(resolve(m[2]), m[1]));
    const { graph, stats } = buildGraph(readGraph(values.out), skills, labels, vocab);
    writeGraph(values.out, graph);
    const artefacts = graph.nodes.filter((n) => n.kind === "artefact").length;
    console.log(`graph: ${artefacts} skills, ${graph.nodes.length} nodes, ${graph.edges.length} edges ` +
      `(extracted ${stats.extracted}, reused ${stats.reused}, kept ${stats.kept}, removed ${stats.removed}, dropped ${stats.dropped})`);
    return 0;
  }

  if (command === "near") {
    const top = values.top === undefined ? 3 : Number(values.top);
    if (!values.graph || !positionals.length || !(Number.isInteger(top) && top > 0)) return usage();
    const index = structureIndex(subgraphsOf(readGraph(values.graph)));
    for (const file of positionals) {
      const text = readFileSync(file, "utf8");
      const ranked = rankByStructure(subgraphOf(extractStructure(text, { where: `given/${file}`, blob: null, vocab })), index);
      console.log(JSON.stringify({ file, neighbours: ranked.slice(0, top) }, null, 2));
    }
    return 0;
  }
  return usage();
}

function usage(why) {
  console.error(why ? `${why}\n${USAGE}` : USAGE);
  return 2;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  console.error(`graph: ${e.message}`);
  process.exitCode = 1;
}
