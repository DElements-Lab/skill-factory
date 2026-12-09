// Audit ranks (SKILL-FACTORY.md §3.2.2, option A): a repoSources entry with role "priority" is read for its Markdown
// tables, not for candidates. A row naming a repository (a GitHub link, or a cell that is only "owner/repo") gets the
// score select.priority gives the text of its recommendation column. The rank only orders repositories that the
// library or the other sources bring; it never adds or removes one (rejected-repos.txt does that, by a person).
import { fold, githubRepos } from "./skillfile.mjs";
import { unescapeMarkdown } from "./links.mjs";

const BARE_REPO_RE = /^([a-z0-9][\w.-]*)\/([\w.-]+)$/i;

/** The cells of a Markdown table line ("| a | b |"), escaped pipes kept inside their cell. */
function cells(line) {
  const t = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  return t.split(/(?<!\\)\|/).map((c) => unescapeMarkdown(c.trim()));
}

const isSeparator = (line) => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line);

/** Repositories a table row names: GitHub links anywhere in it, and cells holding only owner/repo (with backticks or link text). */
function rowRepos(row) {
  const found = new Set(githubRepos(row.join(" ")));
  for (const c of row) {
    const bare = c.replace(/^\[([^\]]*)\]\([^)]*\)$/, "$1").replace(/^`(.*)`$/, "$1").trim().match(BARE_REPO_RE);
    if (bare) found.add(`${bare[1]}/${bare[2]}`.toLowerCase().replace(/\.git$/, ""));
  }
  return [...found];
}

/**
 * The audit levels in some texts.
 * @param {string[]} texts  Markdown, normalised
 * @param {{ column: string, levels: Record<string, number>, unknown: number }} priority  select.priority
 * @returns {{ levels: Map<string, { level: string, score: number }>, tables: number, rows: number, unknownLevels: string[] }}
 *   tables: tables with the recommendation column; a repository named by two rows keeps the higher score;
 *   unknownLevels: recommendation texts select.priority does not list (those rows score `unknown`)
 */
export function auditLevels(texts, priority) {
  const known = new Map(Object.entries(priority.levels).map(([text, score]) => [fold(text), { level: text, score }]));
  const column = fold(priority.column);
  const levels = new Map();
  const unknownLevels = new Set();
  let tables = 0;
  let rows = 0;
  for (const text of texts) {
    const lines = text.split("\n");
    for (let i = 0; i + 1 < lines.length; i++) {
      if (!lines[i].includes("|") || !isSeparator(lines[i + 1])) continue;
      const at = cells(lines[i]).findIndex((h) => fold(h.replace(/[*_`]/g, "")) === column);
      if (at < 0) continue;
      tables++;
      for (i += 2; i < lines.length && lines[i].includes("|") && lines[i].trim(); i++) {
        const row = cells(lines[i]);
        const said = (row[at] ?? "").replace(/[*_`]/g, "").trim();
        const hit = known.get(fold(said));
        if (!hit && said) unknownLevels.add(said.slice(0, 40));
        const value = hit ?? { level: said || "(empty)", score: priority.unknown };
        for (const repo of rowRepos(row.filter((_, j) => j !== at))) {
          rows++;
          const before = levels.get(repo);
          if (!before || value.score > before.score) levels.set(repo, value);
        }
      }
    }
  }
  return { levels, tables, rows, unknownLevels: [...unknownLevels].slice(0, 10) };
}
