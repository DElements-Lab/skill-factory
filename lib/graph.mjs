// Structure graph of skills and duplicate layer 1c (SKILL-FACTORY.md §3.3: option P3, extractor 1).
// Extractor 1 is deterministic and calls no model. It reads, from one SKILL.md:
// - the frontmatter name;
// - headings (not the title) as ordered steps, named "verb object" from config/graph-vocab.json when it finds them;
// - programs in shell code blocks as commands, or as tools when the vocabulary knows them;
// - tool and MCP names the vocabulary knows, anywhere in the text;
// - linked hosts as domains.
// The graph is JSON lines, so a change reads as a diff. It is derived data: rebuilt from the skills whenever a blob,
// the extractor or the vocabulary changes, never the only copy of anything.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fold, linkDomains, normalise, parseSkill, SLUG_RE } from "./skillfile.mjs";
import { descriptionScorer } from "./dedup.mjs";

export const EXTRACTOR = "structure/1";
export const NODE_KINDS = ["artefact", "step", "command", "tool", "mcp", "domain", "symbol", "source"];
export const EDGE_KINDS = ["has_step", "calls", "imports", "derived_from", "supersedes", "similar", "released_as"];
export const CARD_STATUSES = ["candidate", "released", "refused", "superseded", "retired"];
export const ORIGINS = ["repo", "video", "issue", "evolved"];
export const GRAPH_FILES = { nodes: "nodes.jsonl", edges: "edges.jsonl", cards: "cards.jsonl", extractors: "extractors.json" };

const VOCAB_FILE = new URL("../config/graph-vocab.json", import.meta.url);
const VOCAB_SECTIONS = ["verbs", "objects", "platforms", "tools", "mcps"];
const TOKEN_RE = /[a-z0-9]+(?:[.+-][a-z0-9]+)*/g;
const tokenise = (text) => fold(String(text)).match(TOKEN_RE) ?? [];
const round = (x) => Math.round(x * 1000) / 1000;
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * config/graph-vocab.json: each section maps a canonical lower-case name to its aliases. Aliases are folded (no
 * accents, lower case), so Vietnamese may be written with or without accents. One alias may not name two things.
 */
export function loadVocab(file = VOCAB_FILE) {
  const raw = JSON.parse(readFileSync(file, "utf8"));
  if (!Number.isInteger(raw.version) || raw.version < 1) throw new Error("graph-vocab.json: version must be a positive integer");
  const vocab = { version: raw.version };
  for (const s of VOCAB_SECTIONS) {
    const section = raw[s];
    if (!section || typeof section !== "object" || Array.isArray(section)) throw new Error(`graph-vocab.json: ${s} must be an object`);
    const aliases = new Map();
    for (const [name, list] of Object.entries(section)) {
      if (!/^[a-z0-9][a-z0-9.-]*$/.test(name) || !Array.isArray(list) || !list.length) {
        throw new Error(`graph-vocab.json: ${s}.${name} needs a lower-case name and a non-empty list of aliases`);
      }
      for (const alias of list) {
        const key = tokenise(alias).join(" ");
        if (!key) throw new Error(`graph-vocab.json: ${s}.${name} has an empty alias`);
        if (aliases.has(key) && aliases.get(key) !== name) throw new Error(`graph-vocab.json: "${alias}" names both ${aliases.get(key)} and ${name} in ${s}`);
        aliases.set(key, name);
      }
    }
    vocab[s] = { names: new Set(Object.keys(section)), aliases, longest: Math.max(1, ...[...aliases.keys()].map((k) => k.split(" ").length)) };
  }
  return vocab;
}

/** The longest alias of the section starting at token i. */
function matchAt(tokens, i, section) {
  for (let n = Math.min(section.longest, tokens.length - i); n > 0; n--) {
    const name = section.aliases.get(tokens.slice(i, i + n).join(" "));
    if (name) return { name, at: i, len: n };
  }
  return null;
}

function findAll(tokens, section) {
  const found = new Set();
  for (let i = 0; i < tokens.length; i++) {
    const m = matchAt(tokens, i, section);
    if (m) {
      found.add(m.name);
      i += m.len - 1;
    }
  }
  return found;
}

/**
 * A heading as a step: "verb object" when the vocabulary finds a verb (and an object after it, else before it),
 * otherwise the folded heading itself, so two skills share a step only when they name it the same way.
 */
export function stepName(heading, vocab) {
  const t = tokenise(heading);
  // "2.", "Step 3)", "Bước 4:" only number the step: two skills share it when they name it the same.
  while (/^\d+[a-z]?$/.test(t[0] ?? "") || (STEP_WORDS.has(t[0]) && /^\d/.test(t[1] ?? ""))) t.shift();
  let verb = null;
  for (let i = 0; i < t.length && !verb; i++) verb = matchAt(t, i, vocab.verbs);
  if (!verb) return t.join(" ").slice(0, 80) || null;
  const objectIn = (from, to) => {
    for (let i = from; i < to; i++) {
      const m = matchAt(t, i, vocab.objects);
      if (m && m.at + m.len <= to) return m.name;
    }
    return null;
  };
  const object = objectIn(verb.at + verb.len, t.length) ?? objectIn(0, verb.at);
  return object ? `${verb.name} ${object}` : verb.name;
}

const STEP_WORDS = new Set(["step", "phase", "part", "stage", "buoc", "phan", "giai"]);
const SHELL_LANGS = new Set(["", "sh", "bash", "zsh", "fish", "shell", "console", "terminal", "powershell", "pwsh", "ps1", "cmd", "bat"]);
const WRAPPERS = new Set(["sudo", "exec", "time", "env", "nohup", "command"]);

/** Program names a shell line runs: the first word of each piece between &&, ||, | and ;. */
function programsIn(line) {
  const found = [];
  for (const piece of line.split(/&&|\|\||[|;]/)) {
    let s = piece.trim().replace(/^(?:\$|>|PS [^>]*>)\s+/, "");
    if (!s || /^(?:#|\/\/|::|rem\b)/i.test(s)) continue;
    s = s.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/, "");
    let words = s.split(/\s+/);
    while (words.length > 1 && WRAPPERS.has(words[0])) words = words.slice(1);
    const m = words[0].match(/^[A-Za-z][\w.+-]*$/);
    if (m && !/[.]$/.test(m[0])) found.push(m[0].toLowerCase());
  }
  return found;
}

/** Headings (outside code) and fenced code blocks of a markdown body. */
function scanMarkdown(body) {
  const headings = [];
  const blocks = [];
  let fence = null;
  for (const line of body.split("\n")) {
    const f = line.match(/^\s{0,3}(`{3,}|~{3,})\s*([^\s`]*)/);
    if (fence) {
      if (f && f[1][0] === fence.mark[0] && f[1].length >= fence.mark.length && !f[2]) fence = null;
      else fence.lines.push(line);
      continue;
    }
    if (f) {
      fence = { mark: f[1], lang: f[2].toLowerCase(), lines: [] };
      blocks.push(fence);
      continue;
    }
    const h = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (h) headings.push({ level: h[1].length, text: h[2] });
  }
  return { headings, blocks };
}

/**
 * Extractor 1 on one SKILL.md.
 * @param {string} text
 * @param {{ where: string, blob: string|null, vocab: object }} opts  where: "<label>/<path>", the artefact's id
 * @returns {{ artefact: object, nodes: object[], edges: object[] }}
 */
export function extractStructure(text, { where, blob, vocab }) {
  const doc = normalise(String(text));
  const skill = parseSkill(doc);
  const name = skill.fields.name || where.split("/").at(-2) || where;
  const artefact = { id: `artefact:${where}`, kind: "artefact", where, name, blob: blob ?? null, extractor: EXTRACTOR };
  const { headings, blocks } = scanMarkdown(skill.body);

  const steps = headings.filter((h) => h.level > 1).map((h) => stepName(h.text, vocab)).filter(Boolean);
  const calls = { command: new Set(), tool: new Set(), mcp: new Set(), domain: new Set() };
  for (const b of blocks.filter((x) => SHELL_LANGS.has(x.lang))) {
    for (const line of b.lines) {
      for (const p of programsIn(line)) {
        const tool = vocab.tools.aliases.get(p);
        (tool ? calls.tool : calls.command).add(tool ?? p);
      }
    }
  }
  const tokens = tokenise(skill.body);
  for (const t of findAll(tokens, vocab.tools)) calls.tool.add(t);
  for (const m of findAll(tokens, vocab.mcps)) calls.mcp.add(m);
  for (const m of skill.body.matchAll(/\bmcp__([A-Za-z0-9-]+)__/g)) {
    const server = m[1].toLowerCase();
    calls.mcp.add(vocab.mcps.names.has(server) ? server : server.replace(/[^a-z0-9-]/g, ""));
  }
  for (const host of linkDomains(skill.body)) if (!host.startsWith("unparsable:")) calls.domain.add(host.replace(/^www\./, ""));

  const nodes = new Map();
  const add = (kind, key) => {
    const id = `${kind}:${key}`;
    if (!nodes.has(id)) nodes.set(id, { id, kind, name: key });
    return id;
  };
  const edges = steps.map((s, i) => ({ from: artefact.id, to: add("step", s), kind: "has_step", order: i + 1 }));
  for (const kind of Object.keys(calls)) {
    for (const key of [...calls[kind]].sort(byText)) edges.push({ from: artefact.id, to: add(kind, key), kind: "calls" });
  }
  return { artefact, nodes: [...nodes.values()], edges };
}

// ---------- Schema ----------

const isText = (x) => typeof x === "string" && x.length > 0;
const isTextList = (x) => Array.isArray(x) && x.every(isText);
const idKind = (id) => (typeof id === "string" ? id.slice(0, id.indexOf(":")) : "");

/** Errors of one nodes.jsonl row (empty when it is valid). */
export function checkNode(n) {
  const errors = [];
  if (!NODE_KINDS.includes(n?.kind)) return ["kind"];
  if (!isText(n.id) || idKind(n.id) !== n.kind || n.id.length === n.kind.length + 1) errors.push("id");
  if (!isText(n.name)) errors.push("name");
  if (n.kind === "artefact") {
    if (!isText(n.where) || n.id !== `artefact:${n.where}`) errors.push("where");
    if (n.blob !== null && !/^[0-9a-f]{40}$/.test(n.blob ?? "")) errors.push("blob");
    if (!isText(n.extractor)) errors.push("extractor");
  }
  return errors;
}

/** Errors of one edges.jsonl row. */
export function checkEdge(e) {
  const errors = [];
  if (!EDGE_KINDS.includes(e?.kind)) return ["kind"];
  if (idKind(e.from) !== "artefact") errors.push("from");
  if (!NODE_KINDS.includes(idKind(e.to))) errors.push("to");
  if (e.kind === "has_step" && !(Number.isInteger(e.order) && e.order >= 1)) errors.push("order");
  if (e.kind === "similar" && !(typeof e.score === "number" && e.score >= 0 && e.score <= 1)) errors.push("score");
  return errors;
}

/**
 * Errors of one cards.jsonl row: the function card of one version of a skill or tool (§3.3.3). Cards are written by
 * layer 4 (K2); this is the shape they must have.
 * { slug, version, kind: skill|tool, status, intent, triggers[], inputs[], outputs[], steps["verb object"],
 *   platforms[], departments[], groups[],
 *   source: { origin: repo|video|issue|evolved, repo?, commit?, blob?, video?, issue? },
 *   licence: { spdx: string|null, files[] },
 *   release: null | { repo, path, commit, tag, date, agent },
 *   eval: null | { suite, score, model },
 *   extraction: { prompt, model, blob } }
 */
export function checkCard(c, vocab) {
  const errors = [];
  if (!SLUG_RE.test(c?.slug ?? "")) errors.push("slug");
  if (!isText(c?.version)) errors.push("version");
  if (!["skill", "tool"].includes(c?.kind)) errors.push("kind");
  if (!CARD_STATUSES.includes(c?.status)) errors.push("status");
  if (!isText(c?.intent)) errors.push("intent");
  for (const k of ["triggers", "inputs", "outputs", "steps", "platforms", "departments", "groups"]) if (!isTextList(c?.[k])) errors.push(k);
  for (const s of isTextList(c?.steps) ? c.steps : []) {
    const [verb, object, ...rest] = s.split(" ");
    if (!vocab.verbs.names.has(verb) || (object !== undefined && !vocab.objects.names.has(object)) || rest.length) errors.push(`steps: "${s}"`);
  }
  for (const p of isTextList(c?.platforms) ? c.platforms : []) if (!vocab.platforms.names.has(p)) errors.push(`platforms: "${p}"`);
  const src = c?.source;
  if (!ORIGINS.includes(src?.origin)) errors.push("source.origin");
  else if (src.origin === "repo" && !(isText(src.repo) && isText(src.commit))) errors.push("source.repo");
  else if (src.origin === "video" && !isText(src.video)) errors.push("source.video");
  else if (src.origin === "issue" && !Number.isInteger(src.issue)) errors.push("source.issue");
  if (!(c?.licence && (c.licence.spdx === null || isText(c.licence.spdx)) && isTextList(c.licence.files))) errors.push("licence");
  const r = c?.release;
  if (r !== null && !(r && ["repo", "path", "commit", "tag", "date", "agent"].every((k) => isText(r[k])))) errors.push("release");
  const ev = c?.eval;
  if (ev !== null && !(ev && isText(ev.suite) && typeof ev.score === "number" && isText(ev.model))) errors.push("eval");
  const x = c?.extraction;
  if (!(x && isText(x.prompt) && isText(x.model) && /^[0-9a-f]{40}$/.test(x.blob ?? ""))) errors.push("extraction");
  return errors;
}

// ---------- Files ----------

/** The graph directory (missing files read as empty). Throws on a row that is not JSON or fails its schema. */
export function readGraph(dir) {
  const rows = (file, check) => {
    const path = join(dir, file);
    if (!existsSync(path)) return [];
    return readFileSync(path, "utf8").split("\n").filter((l) => l.trim()).map((line, i) => {
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        throw new Error(`${file}:${i + 1}: not JSON`);
      }
      const errors = check(row);
      if (errors.length) throw new Error(`${file}:${i + 1}: ${errors.join(", ")}`);
      return row;
    });
  };
  const ex = join(dir, GRAPH_FILES.extractors);
  return {
    nodes: rows(GRAPH_FILES.nodes, checkNode),
    edges: rows(GRAPH_FILES.edges, checkEdge),
    cards: rows(GRAPH_FILES.cards, () => []), // checked by whoever writes them (K2), carried over here
    extractors: existsSync(ex) ? JSON.parse(readFileSync(ex, "utf8")) : {},
  };
}

/** Rows sorted so the same graph always writes the same bytes. */
export function writeGraph(dir, graph) {
  mkdirSync(dir, { recursive: true });
  const jsonl = (rows) => rows.map((r) => `${JSON.stringify(r)}\n`).join("");
  const nodes = [...graph.nodes].sort((a, b) => byText(a.id, b.id));
  const edges = [...graph.edges].sort((a, b) => byText(a.from, b.from) || byText(a.kind, b.kind) || (a.order ?? 0) - (b.order ?? 0) || byText(a.to, b.to));
  writeFileSync(join(dir, GRAPH_FILES.nodes), jsonl(nodes));
  writeFileSync(join(dir, GRAPH_FILES.edges), jsonl(edges));
  writeFileSync(join(dir, GRAPH_FILES.cards), jsonl(graph.cards ?? []));
  writeFileSync(join(dir, GRAPH_FILES.extractors), `${JSON.stringify(graph.extractors, null, 2)}\n`);
}

/**
 * The structure part of the graph for the skills of the given labels (step `graph`).
 * - An artefact whose blob is unchanged is reused when the graph was built by this extractor and vocabulary version.
 * - Artefacts of other labels are kept, unless the extractor or the vocabulary changed: then they are dropped, since
 *   their text is not here, and come back when their label is built.
 * - An artefact under a given label that is no longer there is removed.
 * - Cards and the other extractors' versions are carried over untouched.
 * @param {{ nodes: object[], edges: object[], cards: object[], extractors: object }} prev  readGraph() of the last run
 * @param {{ where: string, blob: string, text: string }[]} skills  where starts with "<label>/"
 * @param {string[]} labels
 */
export function buildGraph(prev, skills, labels, vocab) {
  const fresh = prev.extractors?.structure === EXTRACTOR && prev.extractors?.vocab === vocab.version;
  const prevNodes = new Map(prev.nodes.map((n) => [n.id, n]));
  const prevEdges = new Map();
  for (const e of prev.edges) prevEdges.set(e.from, [...(prevEdges.get(e.from) ?? []), e]);
  const inLabels = (where) => labels.some((l) => where.startsWith(`${l}/`));
  const stats = { reused: 0, extracted: 0, removed: 0, dropped: 0, kept: 0 };
  const parts = [];
  const given = new Set(skills.map((s) => `artefact:${s.where}`));
  for (const a of prev.nodes.filter((n) => n.kind === "artefact")) {
    if (inLabels(a.where)) {
      if (!given.has(a.id)) stats.removed++;
    } else if (fresh) {
      parts.push({ artefact: a, edges: prevEdges.get(a.id) ?? [] });
      stats.kept++;
    } else {
      stats.dropped++;
    }
  }
  for (const s of skills) {
    const old = prevNodes.get(`artefact:${s.where}`);
    if (fresh && old && old.blob === s.blob) {
      parts.push({ artefact: old, edges: prevEdges.get(old.id) ?? [] });
      stats.reused++;
    } else {
      parts.push(extractStructure(s.text, { where: s.where, blob: s.blob, vocab }));
      stats.extracted++;
    }
  }
  const nodes = new Map();
  for (const p of parts) {
    nodes.set(p.artefact.id, p.artefact);
    for (const n of p.nodes ?? []) nodes.set(n.id, n);
    for (const e of p.edges) {
      if (!nodes.has(e.to)) nodes.set(e.to, prevNodes.get(e.to) ?? { id: e.to, kind: idKind(e.to), name: e.to.slice(idKind(e.to).length + 1) });
    }
  }
  return {
    graph: { nodes: [...nodes.values()], edges: parts.flatMap((p) => p.edges), cards: prev.cards ?? [],
      extractors: { ...prev.extractors, structure: EXTRACTOR, vocab: vocab.version } },
    stats,
  };
}

// ---------- Layer 1c ----------

/** What layer 1c compares: the artefact's call targets and its ordered steps. */
export function subgraphOf({ artefact, edges }) {
  return {
    where: artefact.where,
    name: artefact.name,
    calls: new Set(edges.filter((e) => e.kind === "calls").map((e) => e.to)),
    steps: edges.filter((e) => e.kind === "has_step").sort((a, b) => a.order - b.order).map((e) => e.to),
  };
}

/** Every artefact of a graph read from disk, as subgraphs. */
export function subgraphsOf(graph) {
  const edges = new Map();
  for (const e of graph.edges) edges.set(e.from, [...(edges.get(e.from) ?? []), e]);
  return graph.nodes.filter((n) => n.kind === "artefact").map((a) => subgraphOf({ artefact: a, edges: edges.get(a.id) ?? [] }));
}

const stepPairs = (steps) => new Set(steps.slice(1).map((s, i) => `${steps[i]} -> ${s}`));

/** Inverse frequency weights over the corpus: a node (or step pair) every skill has weighs little. */
export function structureIndex(subgraphs) {
  const df = new Map();
  const bump = (k) => df.set(k, (df.get(k) ?? 0) + 1);
  for (const s of subgraphs) {
    for (const n of s.calls) bump(n);
    for (const p of stepPairs(s.steps)) bump(p);
  }
  const n = subgraphs.length;
  return { subgraphs, weight: (k) => Math.log(1 + (n + 1) / ((df.get(k) ?? 0) + 1)) };
}

/** Weighted Jaccard; null when both sets are empty (nothing to compare). */
function weightedJaccard(a, b, weight) {
  if (!a.size && !b.size) return null;
  let shared = 0;
  let all = 0;
  for (const k of a) {
    all += weight(k);
    if (b.has(k)) shared += weight(k);
  }
  for (const k of b) if (!a.has(k)) all += weight(k);
  return all ? shared / all : 0;
}

/**
 * Every corpus skill by structure score, closest first (score 0 left out). The score is the mean of the parts that
 * have something to compare: weighted Jaccard of the call targets (commands, tools, MCP, domains), and of the pairs
 * of consecutive steps. Each comes with its reason: the shared targets (rarest first) and step pairs.
 */
export function rankByStructure(candidate, index) {
  const pairs = stepPairs(candidate.steps);
  return index.subgraphs.filter((s) => s.where !== candidate.where).map((s) => {
    const calls = weightedJaccard(candidate.calls, s.calls, index.weight);
    const sPairs = stepPairs(s.steps);
    const steps = weightedJaccard(pairs, sPairs, index.weight);
    const parts = [calls, steps].filter((x) => x !== null);
    const score = parts.length ? parts.reduce((x, y) => x + y, 0) / parts.length : 0;
    const shared = [...candidate.calls].filter((k) => s.calls.has(k)).sort((x, y) => index.weight(y) - index.weight(x) || byText(x, y)).slice(0, 6);
    const sharedSteps = [...pairs].filter((p) => sPairs.has(p)).slice(0, 3);
    return { where: s.where, name: s.name, score: round(score), calls: calls === null ? null : round(calls),
      steps: steps === null ? null : round(steps), shared, sharedSteps };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score || byText(a.where, b.where));
}

/**
 * Layer 1c for one run (after 1b, before any model): extractor 1 on each candidate, then its dedup.neighbours
 * closest corpus skills by structure, each with its reason and the TF-IDF score of the two descriptions.
 * Structure alone never refuses: two skills calling the same popular tool look alike. A candidate is refused without
 * a model only when one corpus skill reaches both dedup.structureAt and dedup.functionAt; both are null until K5
 * measures them, and then nothing is refused here.
 * @param {{ key: string, name: string, description: string, text: string, where: string }[]} candidates
 * @param {{ name: string, description: string, text?: string, blob?: string, where: string }[]} corpus
 *   entries without text (earlier selections) have no structure and are not compared
 * @param {{ neighbours?: number, structureAt?: number|null, functionAt?: number|null }} dedup
 * @returns {Map<string, { neighbours: object[], duplicate: string|null }>}
 */
export function layer1c(candidates, corpus, dedup, vocab) {
  const withText = corpus.filter((e) => typeof e.text === "string");
  const index = structureIndex(withText.map((e) => subgraphOf(extractStructure(e.text, { where: e.where, blob: null, vocab }))));
  const entry = new Map(withText.map((e) => [e.where, e]));
  const describe = descriptionScorer([...corpus, ...candidates]);
  const k = dedup.neighbours ?? 3;
  const gate = typeof dedup.structureAt === "number" && typeof dedup.functionAt === "number";
  const results = new Map();
  for (const c of candidates) {
    const ranked = rankByStructure(subgraphOf(extractStructure(c.text, { where: c.where, blob: null, vocab })), index);
    const withDescription = (n) => ({ ...n, description: describe(c, entry.get(n.where)) });
    const neighbours = ranked.slice(0, k).map(withDescription);
    let duplicate = null;
    if (gate) {
      const hit = ranked.filter((n) => n.score >= dedup.structureAt).map(withDescription).find((n) => n.description >= dedup.functionAt);
      if (hit) duplicate = `structure ${hit.score} and description ${hit.description} close to ${hit.where} (layer 1c)`;
    }
    results.set(c.key, { neighbours, duplicate });
  }
  return results;
}
