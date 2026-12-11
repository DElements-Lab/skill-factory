// Audit ranks (SKILL-FACTORY.md §3.2.2, user's choice 09/12): `data/audit.json` of the audit repository, read through a
// repoSources entry with role "priority". Each repository in its `repos` list gets the score select.priority gives the
// text of its `select.priority.column` field (`tier`: adopt, pilot, watch, unknown, reject). Repositories scoring
// `select.priority.candidateAt` or more also become candidates (lib/sources.mjs); the others are only ranked. A score of
// 0 ranks last and drops nothing: a person bans a repository in rejected-repos.txt.
import { fold, githubRepos } from "./skillfile.mjs";

const BARE_REPO_RE = /^([a-z0-9][\w.-]*)\/([\w.-]+)$/i;

/** The repository an Audit row names: its GitHub `url`, else a `repo` field holding only owner/repo. */
export function rowRepo(row) {
  const [linked] = githubRepos(typeof row.url === "string" ? row.url : "");
  if (linked) return linked;
  const bare = (typeof row.repo === "string" ? row.repo.trim() : "").match(BARE_REPO_RE);
  return bare ? `${bare[1]}/${bare[2]}`.toLowerCase().replace(/\.git$/, "") : null;
}

/**
 * The audit levels in some files.
 * @param {string[]} texts  JSON texts, each an Audit packet `{ repos: [{ repo, url, tier, rank, … }] }`
 * @param {{ column: string, levels: Record<string, number>, unknown: number }} priority  select.priority
 * @returns {{ levels: Map<string, { level: string, score: number }>, lists: number, rows: number, unknownLevels: string[] }}
 *   lists: files whose `repos` list has the column; a repository named by two rows keeps the higher score;
 *   unknownLevels: level texts select.priority does not list (those rows score `unknown`)
 * @throws when a text is not JSON
 */
export function auditLevels(texts, priority) {
  const known = new Map(Object.entries(priority.levels).map(([text, score]) => [fold(text), { level: text, score }]));
  const levels = new Map();
  const unknownLevels = new Set();
  let lists = 0;
  let rows = 0;
  for (const text of texts) {
    let packet;
    try {
      packet = JSON.parse(text);
    } catch {
      throw new Error("not JSON");
    }
    const list = Array.isArray(packet?.repos) ? packet.repos.filter((r) => r && typeof r === "object") : [];
    // A renamed field ranks nothing; the caller turns "no list" into a WARNING.
    if (!list.some((r) => Object.hasOwn(r, priority.column))) continue;
    lists++;
    for (const r of list) {
      const repo = rowRepo(r);
      if (!repo) continue;
      const said = typeof r[priority.column] === "string" ? r[priority.column].trim() : "";
      const hit = known.get(fold(said));
      if (!hit && said) unknownLevels.add(said.slice(0, 40));
      const value = hit ?? { level: said || "(empty)", score: priority.unknown };
      rows++;
      const before = levels.get(repo);
      if (!before || value.score > before.score) levels.set(repo, value);
    }
  }
  return { levels, lists, rows, unknownLevels: [...unknownLevels].slice(0, 10) };
}
