// The structure graph and duplicate layer 1c (lib/graph.mjs, bin/graph.mjs; SKILL-FACTORY.md §3.3, K1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { skillsInDir } from "../lib/dedup.mjs";
import { buildGraph, checkCard, checkEdge, checkNode, extractStructure, layer1c, loadVocab, readGraph, stepName, subgraphsOf, toolsInDir,
  writeGraph } from "../lib/graph.mjs";
import { loadSources } from "../lib/sources.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const vocab = loadVocab();
const tmp = (prefix) => mkdtempSync(join(tmpdir(), prefix));
const write = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
};
const fence = "```";
const skill = (name, description, body) => `---\nname: ${name}\ndescription: "${description}"\n---\n\n# ${name}\n\n${body}`;

// Three steps (read, edit, send a video), two vocabulary tools, one unknown program, an MCP server and a domain.
const clipBody = [
  "## Download the video", `${fence}bash`, `$ yt-dlp -o in.mp4 "$URL"`, "# a comment, not a heading", fence, "",
  "## Edit the clip", `${fence}sh`, "FFREPORT=1 sudo ffmpeg -i in.mp4 -t 10 out.mp4 && mediainfo out.mp4 | grep Duration", fence, "",
  `${fence}md`, "## Not a step (inside a code block)", fence, "",
  `${fence}python`, "import requests", fence, "",
  "## Upload the clip", "Post it with mcp__tiktok-uploader__post and read https://www.tiktok.com/creators first.", "",
].join("\n");
const VIDEO_CUT = skill("video-cut", "Download a TikTok video and cut a short clip for a reel", clipBody);
const ORDER_REPORT = skill("order-report", "Summarise Shopee orders into a daily spreadsheet report", [
  "## Fetch the orders", `${fence}bash`, "curl -s https://api.shopee.vn/orders | jq '.orders'", fence, "",
  "## Write the sheet", "Use gws to write the sheet.", "",
].join("\n"));
const SUBTITLE = skill("video-subtitle", "Transcribe a video and burn subtitles into it", [
  "## Transcribe the video", `${fence}bash`, "whisper in.mp4 --language vi", fence, "",
  "## Edit the clip", `${fence}bash`, "ffmpeg -i in.mp4 -vf subtitles=in.srt out.mp4", fence, "",
].join("\n"));

/** A corpus like buildCorpus's: two skills of a department repo and one on this Mac. */
function corpusDirs() {
  const repo = tmp("sf-graph-repo-");
  const local = tmp("sf-graph-local-");
  write(join(repo, "skills/tiktok/video-cut/SKILL.md"), VIDEO_CUT);
  write(join(repo, "skills/shopee/order-report/SKILL.md"), ORDER_REPORT);
  write(join(local, "video-subtitle/SKILL.md"), SUBTITLE);
  return { repo, local };
}

test("graph vocabulary: aliases fold, the longest alias wins, one alias cannot name two things", () => {
  assert.equal(vocab.tools.aliases.get("npm"), "node");
  assert.equal(stepName("Download the video", vocab), "read video");
  assert.equal(stepName("Tải về video TikTok", vocab), "read video");
  assert.equal(stepName("Bước 2: Gửi tin nhắn cho khách", vocab), "send customer");
  assert.equal(stepName("Video: download it", vocab), "read video", "an object before the verb still counts");
  assert.equal(stepName("Report", vocab), "analyse");
  assert.equal(stepName("Overview & Notes", vocab), "overview notes");
  assert.deepEqual(["2. Overview", "Step 3) Overview", "Bước 4: Overview", "10b Overview"].map((h) => stepName(h, vocab)), Array(4).fill("overview"));
  assert.equal(stepName("Top 10 tips", vocab), "top 10 tips", "a number is dropped only at the start");
  const dir = tmp("sf-graph-vocab-");
  const raw = JSON.parse(readFileSync(join(ROOT, "config/graph-vocab.json"), "utf8"));
  const bad = write(join(dir, "v.json"), JSON.stringify({ ...raw, tools: { ...raw.tools, other: ["FFmpeg"] } }));
  assert.throws(() => loadVocab(bad), /"FFmpeg" names both ffmpeg and other in tools/);
  assert.throws(() => loadVocab(write(join(dir, "w.json"), JSON.stringify({ ...raw, version: 0 }))), /version/);
});

test("extractor 1: steps from headings outside code, commands from shell blocks, tools, MCP and domains", () => {
  const { artefact, nodes, edges } = extractStructure(VIDEO_CUT, { where: "repo/skills/tiktok/video-cut/SKILL.md", blob: "a".repeat(40), vocab });
  assert.deepEqual(artefact, { id: "artefact:repo/skills/tiktok/video-cut/SKILL.md", kind: "artefact", where: "repo/skills/tiktok/video-cut/SKILL.md",
    name: "video-cut", blob: "a".repeat(40), extractor: "structure/1" });
  assert.deepEqual(edges.filter((e) => e.kind === "has_step").map((e) => [e.order, e.to]),
    [[1, "step:read video"], [2, "step:edit video"], [3, "step:send video"]]);
  assert.deepEqual(edges.filter((e) => e.kind === "calls").map((e) => e.to).sort(), [
    "command:grep", "command:mediainfo", "domain:tiktok.com", "mcp:tiktok-uploader", "tool:ffmpeg", "tool:python", "tool:yt-dlp",
  ], "a python block names the python tool, but its lines are not shell commands (no command:import)");
  for (const n of [artefact, ...nodes]) assert.deepEqual(checkNode(n), [], n.id);
  for (const e of edges) assert.deepEqual(checkEdge(e), [], e.to);
  const order = extractStructure(ORDER_REPORT, { where: "repo/o/SKILL.md", blob: null, vocab });
  assert.deepEqual(order.edges.filter((e) => e.kind === "calls").map((e) => e.to).sort(), ["domain:api.shopee.vn", "tool:curl", "tool:gws", "tool:jq"]);
  assert.deepEqual(order.edges.filter((e) => e.kind === "has_step").map((e) => e.to), ["step:read order", "step:create document"]);
});

test("graph schema: rows and cards that do not fit are named", () => {
  assert.deepEqual(checkNode({ id: "tool:ffmpeg", kind: "tool", name: "ffmpeg" }), []);
  assert.deepEqual(checkNode({ id: "tool:", kind: "tool", name: "x" }), ["id"]);
  assert.deepEqual(checkNode({ id: "artefact:a/b", kind: "artefact", name: "b", where: "a/c", blob: "xyz", extractor: "structure/1" }), ["where", "blob"]);
  assert.deepEqual(checkEdge({ from: "artefact:a", to: "step:read", kind: "has_step", order: 0 }), ["order"]);
  assert.deepEqual(checkEdge({ from: "artefact:a", to: "artefact:b", kind: "similar", score: 1.5 }), ["score"]);
  assert.deepEqual(checkEdge({ from: "tool:a", to: "nothing:b", kind: "calls" }), ["from", "to"]);
  const card = {
    slug: "video-cut", version: "1.0.0", kind: "skill", status: "released", intent: "Cut a short clip from a TikTok video",
    triggers: ["cut a clip"], inputs: ["video link"], outputs: ["clip"], steps: ["read video", "edit video", "send"],
    platforms: ["tiktok"], departments: ["mkt"], groups: ["tiktok"],
    source: { origin: "repo", repo: "someone/skills", commit: "b".repeat(40) },
    licence: { spdx: "MIT", files: ["LICENSE"] },
    release: { repo: "dept-mkt-ecom", path: "skills/tiktok-auto/video-cut", commit: "c".repeat(40), tag: "skills/v1.2.0", date: "2026-12-09", agent: "sf" },
    eval: null, extraction: { prompt: "card/1", model: "m", blob: "d".repeat(40) },
  };
  assert.deepEqual(checkCard(card, vocab), []);
  assert.deepEqual(checkCard({ ...card, steps: ["cut video", "read video now"], platforms: ["myspace"], release: {}, source: { origin: "issue" } }, vocab),
    ['steps: "cut video"', 'steps: "read video now"', 'platforms: "myspace"', "source.issue", "release"]);
});

test("layer 1c: neighbours by structure with reasons; it refuses only when the description is close too", () => {
  const { repo, local } = corpusDirs();
  const corpus = [...skillsInDir(repo, "repo"), ...skillsInDir(local, "local"), { name: "picked-earlier", description: "no text, not compared", where: "state" }];
  const candidates = [
    { key: "x", name: "tiktok-clip", description: "Download a TikTok video and cut a short clip for reels", text: VIDEO_CUT.replace("video-cut", "tiktok-clip"), where: "up/x/SKILL.md" },
    { key: "y", name: "legal-archive", description: "Archive livestream recordings for the legal team", text: VIDEO_CUT.replace("video-cut", "legal-archive"), where: "up/y/SKILL.md" },
    { key: "z", name: "plain-notes", description: "Keep notes", text: skill("plain-notes", "Keep notes", "Write things down.\n"), where: "up/z/SKILL.md" },
  ];
  const off = layer1c(candidates, corpus, { duplicateAt: 0.8, neighbours: 2, structureAt: null, functionAt: null }, vocab);
  const x = off.get("x");
  assert.equal(x.duplicate, null, "no thresholds yet (K5): nothing is refused");
  assert.equal(x.neighbours.length, 2);
  assert.deepEqual([x.neighbours[0].where, x.neighbours[0].score, x.neighbours[0].calls, x.neighbours[0].steps],
    ["repo/skills/tiktok/video-cut/SKILL.md", 1, 1, 1]);
  assert.ok(x.neighbours[0].shared.includes("mcp:tiktok-uploader") && x.neighbours[0].shared.includes("tool:yt-dlp"));
  assert.ok(!x.neighbours[0].shared.includes("tool:ffmpeg") || x.neighbours[0].shared.indexOf("tool:ffmpeg") > x.neighbours[0].shared.indexOf("mcp:tiktok-uploader"),
    "a target two skills call weighs less than one only this skill calls");
  assert.deepEqual(x.neighbours[0].sharedSteps, ["step:read video -> step:edit video", "step:edit video -> step:send video"]);
  assert.equal(x.neighbours[1].where, "local/video-subtitle/SKILL.md");
  assert.ok(x.neighbours[1].score < x.neighbours[0].score && x.neighbours[0].description > 0.5);
  assert.deepEqual(off.get("z").neighbours, [], "nothing in common, no neighbour");

  const on = layer1c(candidates, corpus, { duplicateAt: 0.8, neighbours: 3, structureAt: 0.6, functionAt: 0.5 }, vocab);
  assert.match(on.get("x").duplicate, /^structure 1 and description 0\.\d+ close to repo\/skills\/tiktok\/video-cut\/SKILL\.md \(layer 1c\)$/);
  assert.equal(on.get("y").duplicate, null, "the same structure with another purpose is not a duplicate");
  assert.ok(on.get("y").neighbours[0].description < 0.5);
});

test("graph files: built incrementally, deterministic, other labels kept until the extractor or vocabulary changes", () => {
  const { repo, local } = corpusDirs();
  const out = tmp("sf-graph-out-");
  const skills = [...skillsInDir(repo, "repo"), ...skillsInDir(local, "local")];
  const first = buildGraph(readGraph(out), skills, ["repo", "local"], vocab);
  assert.deepEqual(first.stats, { reused: 0, extracted: 3, removed: 0, dropped: 0, kept: 0, cards: 0 });
  writeGraph(out, first.graph);
  const bytes = readFileSync(join(out, "edges.jsonl"), "utf8");
  const back = readGraph(out); // every row checked against the schema on the way in
  assert.equal(back.nodes.filter((n) => n.kind === "artefact").length, 3);
  assert.deepEqual(back.extractors, { structure: "structure/1", tool: "tool/1", vocab: 1 });

  const again = buildGraph(back, skills, ["repo", "local"], vocab);
  assert.deepEqual(again.stats, { reused: 3, extracted: 0, removed: 0, dropped: 0, kept: 0, cards: 0 });
  writeGraph(out, again.graph);
  assert.equal(readFileSync(join(out, "edges.jsonl"), "utf8"), bytes, "the same skills write the same bytes");

  write(join(local, "video-subtitle/SKILL.md"), SUBTITLE.replace("whisper in.mp4", "whisper in.mp4 && pandoc in.srt"));
  const onlyLocal = buildGraph(readGraph(out), skillsInDir(local, "local"), ["local"], vocab);
  assert.deepEqual(onlyLocal.stats, { reused: 0, extracted: 1, removed: 0, dropped: 0, kept: 2, cards: 0 });
  assert.ok(onlyLocal.graph.edges.some((e) => e.to === "tool:pandoc"));
  writeGraph(out, onlyLocal.graph);

  const smaller = tmp("sf-graph-repo2-");
  write(join(smaller, "skills/tiktok/video-cut/SKILL.md"), VIDEO_CUT);
  const removed = buildGraph(readGraph(out), skillsInDir(smaller, "repo"), ["repo"], vocab);
  assert.deepEqual(removed.stats, { reused: 1, extracted: 0, removed: 1, dropped: 0, kept: 1, cards: 0 });
  assert.ok(!removed.graph.nodes.some((n) => n.id.includes("order-report")) && !removed.graph.edges.some((e) => e.from.includes("order-report")));

  const v2 = { ...vocab, version: 2 };
  const newVocab = buildGraph(readGraph(out), skillsInDir(local, "local"), ["local"], v2);
  assert.deepEqual(newVocab.stats, { reused: 0, extracted: 1, removed: 0, dropped: 2, kept: 0, cards: 0 });
  assert.deepEqual(newVocab.graph.extractors, { structure: "structure/1", tool: "tool/1", vocab: 2 });

  write(join(out, "nodes.jsonl"), '{"id":"tool:x","kind":"tool"}\n');
  assert.throws(() => readGraph(out), /nodes\.jsonl:1: name/);
});

test("bin/graph.mjs: build then near; usage errors exit 2", () => {
  const { repo, local } = corpusDirs();
  const out = tmp("sf-graph-cli-");
  const run = (...args) => spawnSync(process.execPath, [join(ROOT, "bin/graph.mjs"), ...args], { encoding: "utf8" });
  const built = run("build", "--out", out, `repo=${repo}`, `local=${local}`);
  assert.equal(built.status, 0, built.stderr);
  assert.match(built.stdout, /^graph: 3 skills, 0 tools, \d+ nodes, \d+ edges \(extracted 3, reused 0, kept 0, removed 0, dropped 0, tool cards 0\)/);
  const given = write(join(tmp("sf-graph-given-"), "SKILL.md"), VIDEO_CUT.replace("video-cut", "tiktok-clip"));
  const near = run("near", "--graph", out, "--top", "1", given);
  assert.equal(near.status, 0, near.stderr);
  const found = JSON.parse(near.stdout);
  assert.deepEqual([found.neighbours.length, found.neighbours[0].where, found.neighbours[0].score], [1, "repo/skills/tiktok/video-cut/SKILL.md", 1]);
  assert.equal(run("build", "--out", out).status, 2);
  assert.equal(run("build", "--out", out, `a=${repo}`, `a=${local}`).status, 2);
  assert.equal(run("near", "--graph", out, "--top", "0", given).status, 2);
  assert.equal(run("draw").status, 2);
});

test("sources.json: layer 1c thresholds are both null or both set, functionAt below duplicateAt", () => {
  const real = JSON.parse(readFileSync(join(ROOT, "config/sources.json"), "utf8"));
  assert.deepEqual([real.dedup.structureAt, real.dedup.functionAt, real.dedup.neighbours], [0.5, 0.7, 3], "measured in M2 (bin/dedup-measure.mjs)");
  const dir = tmp("sf-graph-sources-");
  const check = (dedup) => () => loadSources(write(join(dir, "sources.json"), JSON.stringify({ ...real, dedup: { ...real.dedup, ...dedup } })));
  assert.doesNotThrow(check({}));
  assert.doesNotThrow(check({ structureAt: 0.6, functionAt: 0.5 }));
  assert.doesNotThrow(check({ structureAt: undefined, functionAt: undefined, neighbours: undefined }));
  assert.throws(check({ structureAt: null }), /dedup\.structureAt/);
  assert.throws(check({ structureAt: 0.6, functionAt: 0.8 }), /functionAt below duplicateAt/);
  assert.throws(check({ structureAt: 0, functionAt: 0.5 }), /dedup\.structureAt/);
  assert.throws(check({ neighbours: 0 }), /dedup\.neighbours/);
});

test("tools: an artefact of type tool with derived_from, defines, imports and calls edges, and a card; layer 1c leaves it out", () => {
  const vocab = loadVocab();
  const root = tmp("sf-graph-tools-");
  const factory = join(root, "factory");
  const files = {
    "bin/count.mjs": 'import { readFileSync } from "node:fs";\nimport { spawnSync } from "child_process";\nimport { words } from "./words.mjs";\n' +
      'export default function main() {}\nspawnSync("wc", ["-w"]);\n',
    "bin/words.mjs": "export const words = (t) => t.split(/\\s+/).length;\nexport async function* chunks() {}\nconst a = 1;\nexport { a as alias };\n",
    "bin/run.sh": '#!/bin/bash\n# count with jq\nhelper() {\n  grep -c x "$1"\n}\nfunction other {\n  helper "$1" | jq .\n}\nif [ -n "$1" ]; then other "$1"; fi\n',
    "test/words.test.mjs": "export const notMine = 1;\n",
    "LICENSE": "MIT\n",
  };
  for (const [f, t] of Object.entries(files)) write(join(factory, "auto-word-count/program", f), t);
  const manifest = { name: "auto-word-count", version: "1.0.0", runtime: "node", licence: "MIT", skill: "auto-word-count",
    files: Object.fromEntries(Object.keys(files).map((f) => [f, "0".repeat(64)])), derived_from: { repo: "someone/wc", commit: "a".repeat(40) } };
  write(join(factory, "auto-word-count/program/TOOL.json"), JSON.stringify(manifest));
  write(join(factory, "auto-asked/program/TOOL.json"), JSON.stringify({ name: "auto-asked", version: "0.1.0", runtime: "bash", licence: "MIT",
    files: { "run.sh": "0".repeat(64) }, derived_from: null, issue: 12 }));
  write(join(factory, "auto-asked/program/run.sh"), "ffmpeg -i \"$1\" out.mp3\n");
  write(join(factory, "auto-broken/program/TOOL.json"), "not json");
  const released = join(root, "ecom");
  write(join(released, "tiktok/programs/auto-word-count/TOOL.json"), JSON.stringify(manifest));

  const tools = [...toolsInDir(factory, "factory"), ...toolsInDir(released, "ecom")].map((t) => ({ ...t, description: "Count the words of a text file." }));
  assert.deepEqual(tools.map((t) => t.where), ["factory/auto-asked/program/TOOL.json", "factory/auto-word-count/program/TOOL.json",
    "ecom/tiktok/programs/auto-word-count/TOOL.json"]);
  assert.deepEqual(tools[1].files.map((f) => f.name), ["bin/count.mjs", "bin/run.sh", "bin/words.mjs"], "code files only, tests left out");
  const { graph, stats } = buildGraph({ nodes: [], edges: [], cards: [], extractors: {} }, [], ["factory", "ecom"], vocab, tools);
  assert.deepEqual([stats.extracted, stats.cards], [3, 2]);
  for (const n of graph.nodes) assert.deepEqual(checkNode(n), [], n.id);
  for (const e of graph.edges) assert.deepEqual(checkEdge(e), [], `${e.from} ${e.kind} ${e.to}`);

  const id = "artefact:factory/auto-word-count/program/TOOL.json";
  const a = graph.nodes.find((n) => n.id === id);
  assert.deepEqual([a.type, a.name, a.version, a.runtime, a.extractor], ["tool", "auto-word-count", "1.0.0", "node", "tool/1"]);
  assert.match(a.blob, /^[0-9a-f]{40}$/);
  const to = (from, kind) => graph.edges.filter((e) => e.from === from && e.kind === kind).map((e) => e.to);
  assert.deepEqual(to(id, "derived_from"), [`source:someone/wc@${"a".repeat(40)}`]);
  assert.deepEqual(to(id, "defines"), ["symbol:auto-word-count/bin/count.mjs#main", "symbol:auto-word-count/bin/run.sh#helper",
    "symbol:auto-word-count/bin/run.sh#other", "symbol:auto-word-count/bin/words.mjs#alias", "symbol:auto-word-count/bin/words.mjs#chunks",
    "symbol:auto-word-count/bin/words.mjs#words"]);
  assert.deepEqual(to(id, "imports"), ["symbol:node:child_process", "symbol:node:fs"]);
  assert.deepEqual(to(id, "calls"), ["command:grep", "command:wc", "tool:jq"]);
  const asked = "artefact:factory/auto-asked/program/TOOL.json";
  assert.deepEqual([to(asked, "derived_from"), to(asked, "calls")], [["source:issue#12"], ["tool:ffmpeg"]]);

  // One card per tool version; the released copy (under <platform>/programs/) gives its status and platform.
  assert.deepEqual(graph.cards.map((c) => [c.slug, c.status, c.platforms, c.source.origin]),
    [["auto-asked", "candidate", [], "issue"], ["auto-word-count", "released", ["tiktok"], "repo"]]);
  for (const c of graph.cards) assert.deepEqual(checkCard(c, vocab), [], c.slug);
  assert.deepEqual(graph.cards[1].licence, { spdx: "MIT", files: ["LICENSE"] });
  assert.deepEqual(graph.cards[1].extraction, { prompt: "tool-manifest/1", model: "none", blob: a.blob });

  // A rebuild reuses unchanged tools, and a card layer 4 wrote (K2) for that version stays instead of this one.
  const out = tmp("sf-graph-tools-out-");
  writeGraph(out, graph);
  const back = readGraph(out);
  assert.deepEqual(subgraphsOf(back), []);
  const k2 = { ...graph.cards[1], intent: "Counts the words of a file.", extraction: { prompt: "card/1", model: "m", blob: a.blob } };
  const again = buildGraph({ ...back, cards: [k2] }, [], ["factory", "ecom"], vocab, tools);
  assert.deepEqual([again.stats.reused, again.stats.extracted], [3, 0]);
  assert.deepEqual(again.graph.cards.map((c) => [c.slug, c.intent]), [["auto-word-count", "Counts the words of a file."], ["auto-asked", "Count the words of a text file."]]);
});
