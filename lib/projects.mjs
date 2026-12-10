// Loop A, third source of draft-skills (user's choices R1, R2, R5 of 10/12): GitHub projects the Audit rates `adopt`
// or `pilot` (`data/audit.json` of the audit repository, the data behind its Vercel report). A project is not a skill:
// the drafter reads what the Audit says about it and its README, decides whether staff of one department could use it
// in their work through a chat assistant, and if so writes the skill in its own words and names that department.
// Nothing of the project is copied: SKILL.md holds the drafter's words only, PROVENANCE.md names the project.
import { rowRepo } from "./audit.mjs";
import { fold } from "./skillfile.mjs";
import { projectKey } from "./state.mjs";

/** Audit fields shown to the drafter, in this order, before the README. */
const AUDIT_FIELDS = ["description", "application", "conditions", "pros", "cons", "uncertainty"];

/**
 * Projects to draft from, best first: Audit rows whose tier is one of `tiers` (earlier in the list ranks higher, then
 * the Audit's own rank), not closed and not on their way to the factory; ones drafted before and free again first.
 * @param {string} text data/audit.json
 * @param {{ tiers: string[], keys: Map<string, { closed: boolean, inFlight: boolean, lastSelected?: string }> }} o
 * @returns {{ rows: { slug: string, row: object, retry: boolean }[], counts: { listed: number, tier: number, closed: number, inFlight: number },
 *   published: string|null }} published: the Audit's own date (its "published" field, dd/mm/yyyy), as yyyy-mm-dd
 * @throws when the text is not an Audit packet
 */
export function auditProjects(text, { tiers, keys }) {
  let packet;
  try {
    packet = JSON.parse(text);
  } catch {
    throw new Error("Audit: not JSON");
  }
  if (!Array.isArray(packet?.repos)) throw new Error("Audit: no repos list");
  const order = tiers.map(fold);
  const counts = { listed: packet.repos.length, tier: 0, closed: 0, inFlight: 0 };
  const seen = new Set();
  const rows = [];
  for (const row of packet.repos) {
    if (!row || typeof row !== "object") continue;
    const level = order.indexOf(fold(typeof row.tier === "string" ? row.tier : ""));
    const slug = rowRepo(row);
    if (level < 0 || !slug || seen.has(slug)) continue;
    seen.add(slug);
    counts.tier++;
    const s = keys.get(projectKey(slug));
    if (s?.closed) counts.closed++;
    else if (s?.inFlight) counts.inFlight++;
    else rows.push({ slug, row, retry: Boolean(s?.lastSelected), level, rank: Number.isFinite(row.rank) ? row.rank : Infinity });
  }
  rows.sort((a, b) => Number(b.retry) - Number(a.retry) || a.level - b.level || a.rank - b.rank || a.slug.localeCompare(b.slug));
  const day = String(packet.published ?? "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const published = day ? `${day[3]}-${day[2].padStart(2, "0")}-${day[1].padStart(2, "0")}` : null;
  return { rows: rows.map(({ slug, row, retry }) => ({ slug, row, retry })), counts, published };
}

/** README text a drafter can read: prose lines, no code blocks, no HTML, no badge or image lines. */
export function readmeLines(text) {
  const out = [];
  let fence = null;
  for (const raw of String(text).replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    const open = line.match(/^(`{3,}|~{3,})/);
    if (open) {
      if (!fence) fence = open[1][0];
      else if (line.startsWith(fence)) fence = null;
      continue;
    }
    if (fence || !line) continue;
    if (/^(<[^>]*>\s*)+$/.test(line) || /^(\[?!\[[^\]]*\]\([^)]*\)\]?(\([^)]*\))?\s*)+$/.test(line)) continue;
    const plain = line.replace(/<[^>]*>/g, " ").replace(/!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
    if (/[\p{L}\p{N}]/u.test(plain)) out.push(plain);
  }
  return out;
}

/**
 * A project as a draft-skills record: numbered lines (00:00:01, 00:00:02…, like a factory request) holding the Audit's
 * notes and then the README, so a step's "at" and "quote" point at the line they come from.
 * @param {{ slug: string, row: object, info: { fullName: string, licence: string }, commit: string, readme: string }} p
 */
export function projectRecord({ slug, row, info, commit, readme }) {
  const transcript = [];
  const add = (text) => {
    const seconds = transcript.length + 1;
    const at = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map((n) => String(n).padStart(2, "0")).join(":");
    transcript.push({ at, seconds, text });
  };
  const details = row.details && typeof row.details === "object" ? row.details : {};
  for (const k of AUDIT_FIELDS) {
    const v = details[k];
    for (const text of (Array.isArray(v) ? v : [v]).filter((x) => typeof x === "string" && x.trim())) add(`Audit ${k}: ${text.trim()}`);
  }
  for (const text of readmeLines(readme)) add(`README: ${text}`);
  return {
    videoId: null, issue: null, project: slug, title: info.fullName, creator: info.fullName.split("/")[0], language: "unknown",
    transcript, transcriptChars: transcript.reduce((n, l) => n + l.text.length, 0),
    commit, licence: info.licence, tier: typeof row.tier === "string" ? row.tier : null,
    category: typeof row.category === "string" ? row.category : null,
  };
}
