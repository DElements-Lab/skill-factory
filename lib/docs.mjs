// Department documents as a draft-skills source (user's choice of 10/12): the SOW, SOPs, knowledge notes and agent
// instructions inside each department repo. A document is cut at its headings into parts of at most `maxChars`; each
// part is one drafting turn whose skill goes to the department that owns the repo, never elsewhere.
import { readmeLines } from "./projects.mjs";

const HEADING_RE = /^#{1,3}\s/;

/**
 * The Markdown files of one repo tree a doc source covers: under one of `paths`, not a skill, not under `.agents/`.
 * @param {{ path: string, type: string, size?: number }[]} tree GitHub git tree, recursive
 * @param {{ paths: string[], minChars: number }} o
 */
export function docFiles(tree, { paths, minChars }) {
  return tree.filter((e) => e.type === "blob" && /\.md$/i.test(e.path) && /^[A-Za-z0-9._/-]{1,300}$/.test(e.path)
    && paths.some((p) => e.path.startsWith(p)) && !/(^|\/)(skills|\.agents)\//.test(e.path) && !/(^|\/)SKILL\.md$/.test(e.path)
    && (e.size ?? Infinity) >= minChars).map((e) => e.path).sort();
}

/**
 * One document cut into parts of whole sections (a heading of level 1-3 starts one), each at most `maxChars`; a longer
 * section is cut between lines. Code blocks, HTML and image lines go (readmeLines). Parts under `minChars` are dropped.
 * @returns {string[][]} the lines of each part
 */
export function docParts(text, { maxChars, minChars }) {
  const sections = [];
  for (const line of readmeLines(text)) {
    if (!sections.length || HEADING_RE.test(line)) sections.push([]);
    sections.at(-1).push(line.slice(0, maxChars));
  }
  const parts = [];
  let cur = [];
  let size = 0;
  const flush = () => {
    if (cur.length) parts.push(cur);
    cur = [];
    size = 0;
  };
  for (const section of sections) {
    const len = section.reduce((n, l) => n + l.length + 1, 0);
    if (size && size + len > maxChars) flush();
    for (const line of section) {
      if (size && size + line.length + 1 > maxChars) flush();
      cur.push(line);
      size += line.length + 1;
    }
  }
  flush();
  return parts.filter((p) => p.filter((l) => !HEADING_RE.test(l)).join(" ").length >= minChars);
}

/**
 * A document part as a draft-skills record: numbered lines (00:00:01…, like a factory request), so a step's "at" and
 * "quote" point at the line they come from. `target` is the department that owns the repo: the skill goes there.
 * @param {{ owner: string, repo: string, path: string, n: number, of: number, commit: string, target: string, lines: string[] }} p
 */
export function docRecord({ owner, repo, path, n, of, commit, target, lines }) {
  const transcript = lines.map((text, i) => {
    const seconds = i + 1;
    const at = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map((x) => String(x).padStart(2, "0")).join(":");
    return { at, seconds, text };
  });
  return {
    videoId: null, issue: null, project: null, doc: `${owner}/${repo}`.toLowerCase() + `:${path}#${n}`,
    title: `${path} (part ${n} of ${of})`, creator: `${owner}/${repo}`, language: "unknown",
    transcript, transcriptChars: transcript.reduce((s, l) => s + l.text.length, 0),
    repo: `${owner}/${repo}`, path, part: n, commit, target,
  };
}

/** Parts of several departments, one of each in turn, so a run spreads over the departments that still need skills. */
export function interleave(groups) {
  const out = [];
  for (let i = 0; groups.some((g) => i < g.length); i++) for (const g of groups) if (i < g.length) out.push(g[i]);
  return out;
}
