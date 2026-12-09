// Duplicate check before any AI reads a candidate, against every skill that already exists (the department repos, the
// skills installed on this Mac, earlier selections) and against candidates this run already accepted:
// same file (git blob SHA), same normalised name, or a name + description too close by TF-IDF cosine.
// TF-IDF instead of plain word overlap: words every skill uses ("use when", "agent", "skill") get almost no weight, so
// two skills only score high when they share the words that say what they are for. It does not see a duplicate
// written in another language (Vietnamese vs English).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fold, normalise, parseSkill } from "./skillfile.mjs";
import { gitBlobSha } from "./upstream.mjs";

const MAX_SKILL_BYTES = 1024 * 1024;

/** "SEO_Audit", "seo-audit" and "seoaudit" are one name. */
export const normName = (name) => fold(String(name ?? "")).replace(/[^a-z0-9]+/g, "");

const tokens = (text) => fold(text).match(/[a-z0-9]{2,}/g) ?? [];

/**
 * Every SKILL.md under dir (dot folders skipped, depth-bounded so a symlink loop ends).
 * text: the normalised file, for layer 1c (lib/graph.mjs).
 * @returns {{ name: string, description: string, blob: string, where: string, text: string }[]}
 */
export function skillsInDir(dir, label, maxDepth = 5) {
  const found = [];
  const walk = (d, depth) => {
    for (const entry of readdirSync(d)) {
      if (entry.startsWith(".")) continue;
      const path = join(d, entry);
      const st = statSync(path, { throwIfNoEntry: false });
      if (!st) continue; // a dangling symlink: nothing to compare against
      if (st.isDirectory() && depth < maxDepth) walk(path, depth + 1);
      else if (st.isFile() && entry.toLowerCase() === "skill.md" && st.size <= MAX_SKILL_BYTES) {
        const buf = readFileSync(path);
        const text = normalise(buf.toString("utf8"));
        const skill = parseSkill(text);
        const folder = relative(dir, d).split(/[\\/]/).at(-1) || entry;
        found.push({ name: skill.fields.name || folder, description: skill.fields.description ?? "", blob: gitBlobSha(buf),
          where: `${label}/${relative(dir, path).replace(/\\/g, "/")}`, text });
      }
    }
  };
  walk(dir, 0);
  return found;
}

function vectoriser(texts) {
  const df = new Map();
  for (const t of texts) for (const w of new Set(tokens(t))) df.set(w, (df.get(w) ?? 0) + 1);
  const n = texts.length;
  return (text) => {
    const tf = new Map();
    for (const w of tokens(text)) tf.set(w, (tf.get(w) ?? 0) + 1);
    let norm = 0;
    for (const [w, f] of tf) {
      const v = f * (Math.log((n + 1) / ((df.get(w) ?? 0) + 1)) + 1);
      tf.set(w, v);
      norm += v * v;
    }
    norm = Math.sqrt(norm) || 1;
    for (const [w, v] of tf) tf.set(w, v / norm);
    return tf;
  };
}

function cosine(a, b) {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let sum = 0;
  for (const [w, v] of small) sum += v * (large.get(w) ?? 0);
  return sum;
}

const docText = (s) => `${String(s.name ?? "").replace(/[-_]+/g, " ")} ${s.description ?? ""}`;
const round = (x) => Math.round(x * 1000) / 1000;

/** TF-IDF cosine of two skills' name and description, with word weights taken over docs. */
export function descriptionScorer(docs) {
  const vec = vectoriser(docs.map(docText));
  return (a, b) => round(cosine(vec(docText(a)), vec(docText(b))));
}

/**
 * Greedy in the order given (the caller ranks candidates): the first of two near-identical candidates is kept.
 * @param {{ key: string, name: string, description: string, blob: string, where: string }[]} candidates
 * @param {{ name: string, description: string, blob: string, where: string }[]} existing
 * @param {{ duplicateAt: number, similarShown: number }} opts
 * `existing` entries are installed skills unless they carry another `kind` (select-skills marks earlier selections
 * "selected"); candidates accepted earlier in the run are "candidate". Every kind counts for the duplicate verdict;
 * `similar` lists the `similarShown` closest installed skills only, for PROVENANCE.md and the reviewer.
 * @returns {Map<string, { duplicate: string|null,
 *   similar: { where: string, name: string, score: number, kind: string, description: string }[] }>}
 */
export function findDuplicates(candidates, existing, { duplicateAt, similarShown }) {
  const vec = vectoriser([...existing, ...candidates].map(docText));
  const pool = existing.map((e) => ({ ...e, kind: e.kind ?? "installed", vec: vec(docText(e)) }));
  const byName = new Map();
  const byBlob = new Map();
  for (const e of existing) {
    if (!byName.has(normName(e.name))) byName.set(normName(e.name), e.where);
    if (e.blob && !byBlob.has(e.blob)) byBlob.set(e.blob, e.where);
  }
  const results = new Map();
  for (const c of candidates) {
    const v = vec(docText(c));
    const scored = pool.map((p) => ({ where: p.where, name: p.name, score: round(cosine(v, p.vec)), kind: p.kind,
      description: String(p.description ?? "").slice(0, 300) }))
      .sort((a, b) => b.score - a.score);
    const closest = scored[0];
    const similar = scored.filter((s) => s.kind === "installed").slice(0, similarShown);
    let duplicate = null;
    if (c.blob && byBlob.has(c.blob)) duplicate = `same file as ${byBlob.get(c.blob)}`;
    else if (byName.has(normName(c.name))) duplicate = `same name as ${byName.get(normName(c.name))}`;
    else if (closest && closest.score >= duplicateAt) duplicate = `too close to ${closest.where} (${closest.score})`;
    results.set(c.key, { duplicate, similar });
    if (!duplicate) {
      const where = `candidate ${c.where}`;
      pool.push({ ...c, where, kind: "candidate", vec: v });
      byName.set(normName(c.name), where);
      if (c.blob) byBlob.set(c.blob, where);
    }
  }
  return results;
}
