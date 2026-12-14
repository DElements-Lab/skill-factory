// sf_graph_backfill, structure part, and K3's blob check (bin/graph-backfill.mjs, lib/graph.mjs; SKILL-FACTORY.md §3.3, K4).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { artefactsIn, buildGraph, graphCounts, loadVocab, staleArtefacts } from "../lib/graph.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const vocab = loadVocab();
const tmp = (prefix) => mkdtempSync(join(tmpdir(), prefix));
const write = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
};
const fence = "```";
const skill = (name, body) => `---\nname: ${name}\ndescription: "${name} for the backfill test"\n---\n\n# ${name}\n\n${body}`;
const CUT = skill("video-cut", ["## Download the video", `${fence}bash`, "yt-dlp -o in.mp4 \"$URL\"", fence, "",
  "## Edit the clip", `${fence}bash`, "ffmpeg -i in.mp4 out.mp4", fence, ""].join("\n"));
const ORDERS = skill("order-report", ["## Fetch the orders", `${fence}bash`, "curl -s https://api.shopee.vn/orders | jq .", fence, ""].join("\n"));
const NOTES = skill("meeting-notes", "## Write the notes\nUse gws to write the doc.\n");

/** A checkout with three released skills. */
function checkout() {
  const dir = tmp("sf-backfill-repo-");
  write(join(dir, "skills/media-auto/video-cut/SKILL.md"), CUT);
  write(join(dir, "skills/ecom-auto/order-report/SKILL.md"), ORDERS);
  write(join(dir, "skills/office-auto/meeting-notes/SKILL.md"), NOTES);
  return dir;
}

test("staleArtefacts: a changed blob and a gone file under the given labels, nothing of other labels", () => {
  const dir = checkout();
  const before = artefactsIn([{ label: "dept-a", dir }]);
  const prev = buildGraph({ nodes: [], edges: [], cards: [], extractors: {} }, before.skills, ["dept-a"], vocab).graph;
  prev.nodes.push({ id: "artefact:other/skills/x/SKILL.md", kind: "artefact", where: "other/skills/x/SKILL.md", name: "x",
    blob: "f".repeat(40), extractor: "structure/1" });
  assert.deepEqual(staleArtefacts(prev, before.skills, ["dept-a"]), [], "same checkout: nothing stale");

  write(join(dir, "skills/media-auto/video-cut/SKILL.md"), `${CUT}\n## Upload the clip\n`);
  renameSync(join(dir, "skills/ecom-auto/order-report"), join(dir, "skills/ecom-auto/order-report-old"));
  const now = artefactsIn([{ label: "dept-a", dir }]);
  const stale = staleArtefacts(prev, now.skills, ["dept-a"]);
  const was = (where) => prev.nodes.find((n) => n.where === where).blob;
  assert.deepEqual(stale, [
    { where: "dept-a/skills/ecom-auto/order-report/SKILL.md", type: "skill", was: was("dept-a/skills/ecom-auto/order-report/SKILL.md"),
      now: null, why: "gone" },
    { where: "dept-a/skills/media-auto/video-cut/SKILL.md", type: "skill", was: was("dept-a/skills/media-auto/video-cut/SKILL.md"),
      now: now.skills.find((s) => s.where === "dept-a/skills/media-auto/video-cut/SKILL.md").blob, why: "changed" },
  ]);
  assert.notEqual(stale[1].was, stale[1].now);
});

test("graphCounts: artefacts, nodes reached and edges per label", () => {
  const a = checkout();
  const b = tmp("sf-backfill-b-");
  write(join(b, "skills/x-auto/video-cut/SKILL.md"), CUT);
  const { skills } = artefactsIn([{ label: "a", dir: a }, { label: "b", dir: b }]);
  const { graph } = buildGraph({ nodes: [], edges: [], cards: [], extractors: {} }, skills, ["a", "b"], vocab);
  const counts = graphCounts(graph, ["a", "b"]);
  const edgesFrom = (l) => graph.edges.filter((e) => e.from.startsWith(`artefact:${l}/`));
  assert.equal(counts.a.artefacts, 3);
  assert.deepEqual([counts.a.skills, counts.a.tools, counts.a.edges], [3, 0, edgesFrom("a").length]);
  assert.deepEqual(counts.b, { artefacts: 1, skills: 1, tools: 0, nodes: 1 + new Set(edgesFrom("b").map((e) => e.to)).size,
    edges: edgesFrom("b").length });
  assert.ok(counts.b.edges > 0);
});

test("bin/graph-backfill.mjs: report counts, unchanged artefacts reused, changed and gone ones rebuilt with WARNING", () => {
  const repo = checkout();
  const first = tmp("sf-backfill-out1-");
  const second = tmp("sf-backfill-out2-");
  const run = (...args) => spawnSync(process.execPath, [join(ROOT, "bin/graph-backfill.mjs"), ...args], { encoding: "utf8" });
  const report = (dir) => JSON.parse(readFileSync(join(dir, "backfill-report.json"), "utf8"));

  const one = run("--out", first, `dept-a=${repo}`);
  assert.equal(one.status, 0, one.stderr);
  assert.match(one.stdout, /^graph-backfill: 3 artefacts, \d+ nodes, \d+ edges \(rebuilt 3, reused 0, removed 0, kept 0, dropped 0\)/);
  assert.match(one.stdout, /cards: not done/);
  assert.doesNotMatch(one.stdout, /WARNING/);
  const r1 = report(first);
  assert.deepEqual([r1.part, r1.model, r1.pushed, r1.cards.done], ["structure", "none", false, false]);
  assert.deepEqual(r1.artefacts, { rebuilt: 3, reused: 0, removed: 0, kept: 0, dropped: 0 });
  assert.equal(r1.labels["dept-a"].artefacts, 3);
  assert.deepEqual(Object.keys(r1.total), ["artefacts", "nodes", "edges"]);
  const nodes = readFileSync(join(first, "nodes.jsonl"), "utf8").trim().split("\n");
  assert.equal(r1.total.nodes, nodes.length);
  for (const f of ["edges.jsonl", "cards.jsonl", "extractors.json"]) assert.ok(existsSync(join(first, f)), f);

  write(join(repo, "skills/media-auto/video-cut/SKILL.md"), `${CUT}\n## Upload the clip\n`);
  renameSync(join(repo, "skills/office-auto/meeting-notes"), join(repo, "skills/office-auto/notes"));
  const two = run("--graph", first, "--out", second, `dept-a=${repo}`);
  assert.equal(two.status, 0, two.stderr);
  const r2 = report(second);
  // video-cut changed, meeting-notes moved (gone at its old path, new at the other): 2 rebuilt, 1 reused, 1 removed.
  assert.deepEqual(r2.artefacts, { rebuilt: 2, reused: 1, removed: 1, kept: 0, dropped: 0 });
  assert.deepEqual(r2.stale.map((s) => [s.where, s.why]), [
    ["dept-a/skills/media-auto/video-cut/SKILL.md", "changed"],
    ["dept-a/skills/office-auto/meeting-notes/SKILL.md", "gone"],
  ]);
  assert.equal(r2.warnings.length, 2);
  for (const w of r2.warnings) assert.ok(two.stdout.includes(w), w);
  assert.match(r2.warnings[0], /^WARNING dept-a\/skills\/media-auto\/video-cut\/SKILL\.md: blob [0-9a-f]{40} in the earlier graph, [0-9a-f]{40} in the checkout: rebuilt$/);
  assert.match(r2.warnings[1], /^WARNING dept-a\/skills\/office-auto\/meeting-notes\/SKILL\.md: .* gone from the checkout: removed$/);
  const where = readFileSync(join(second, "nodes.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((n) => n.kind === "artefact")
    .map((n) => n.where).sort();
  assert.deepEqual(where, ["dept-a/skills/ecom-auto/order-report/SKILL.md", "dept-a/skills/media-auto/video-cut/SKILL.md",
    "dept-a/skills/office-auto/notes/SKILL.md"]);

  // A GitHub repository name keeps its capitals as the label (Common-Skills, as the catalog graph names it).
  const third = tmp("sf-backfill-caps-");
  const caps = run("--out", third, `Common-Skills=${repo}`);
  assert.equal(caps.status, 0, caps.stderr);
  assert.ok(Object.keys(report(third).labels).includes("Common-Skills"));
  assert.equal(run("--out", second, `_a=${repo}`).status, 2, "a label must start with a letter or digit");
  assert.equal(run("--out", second).status, 2, "no root");
  assert.equal(run("--out", second, `a=${repo}`, `a=${repo}`).status, 2, "a label twice");
  assert.equal(run("--out", second, "--graph", join(repo, "nope"), `a=${repo}`).status, 1, "no earlier graph there");
});

test("sf_graph_backfill.yaml: no trigger, no secret in use, pause first, nothing pushed; registered without a trigger", () => {
  const yaml = readFileSync(join(ROOT, ".harness", "sf_graph_backfill.yaml"), "utf8");
  const live = yaml.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
  assert.doesNotMatch(live, /<\+secrets|<\+trigger/, "the read App step stays commented out");
  assert.doesNotMatch(yaml, /\bgit push\b|--publish|--record|contents:write/);
  assert.match(live, /^\s+identifier: pause$/m);
  assert.ok(live.indexOf("identifier: pause") < live.indexOf("identifier: structure"));
  assert.match(live, /^\s+condition: <\+variable\.sf_pause> != "true"$/m);
  assert.match(live, /^\s+rm -f "\$HOME\/\.netrc"$/m);
  assert.match(live, /node bin\/graph-backfill\.mjs --out "\$w\/graph" "skill-factory=\$w\/src\/skill-factory"$/m);
  assert.match(yaml, /--permissions contents:read/);
  assert.doesNotMatch(yaml, /\t/, "YAML takes no tabs");
  const spec = JSON.parse(readFileSync(join(ROOT, "infra/harness.json"), "utf8"));
  assert.equal(spec.pipelines.find((p) => p.identifier === "sf_graph_backfill")?.filePath, ".harness/sf_graph_backfill.yaml");
  assert.ok(!spec.triggers.some((t) => t.pipeline === "sf_graph_backfill"));
});
