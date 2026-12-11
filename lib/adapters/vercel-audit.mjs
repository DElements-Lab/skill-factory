// Type "vercel-audit": the GitHub projects an Audit report page rates (github-skill-audit on Vercel). The page has no
// data file of its own; it carries the whole packet in <script type="application/json" id="audit-data">. Each project
// whose tier is in `tiers` and whose category has a department rule is a candidate; lib/projects.mjs turns it into a record.
import { readCapped } from "../drive.mjs";
import { auditProjects } from "../projects.mjs";
import { projectKey } from "../state.mjs";

export const KIND = "project";
export const KEYS = ["url", "tiers", "maxAgeDays", "maxBytes"];
// Plain http only for a test server on this machine.
const URL_RE = /^(https:\/\/[a-z0-9.-]+|http:\/\/127\.0\.0\.1:\d{1,5})(\/[\w./-]*)?$/;
const DATA_RE = /<script\b(?=[^>]*\bid="audit-data")[^>]*>([\s\S]*?)<\/script>/i;
const TIMEOUT_MS = 60_000;
const DAY_MS = 86_400_000;

export function check(s) {
  const bad = [];
  if (typeof s.url !== "string" || !URL_RE.test(s.url)) bad.push("url (https)");
  if (!Array.isArray(s.tiers) || !s.tiers.length || !s.tiers.every((t) => typeof t === "string" && t)) bad.push("tiers (a list, best first)");
  if (!Number.isInteger(s.maxAgeDays) || s.maxAgeDays < 1) bad.push("maxAgeDays (days)");
  if (!Number.isInteger(s.maxBytes) || s.maxBytes < 1) bad.push("maxBytes");
  return bad;
}

export async function read(s, { fetchFn = fetch, now, departmentsOf }) {
  const res = await fetchFn(s.url, { redirect: "error", headers: { accept: "text/html" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`page: HTTP ${res.status}`);
  const data = (await readCapped(res, s.maxBytes, "page")).toString("utf8").match(DATA_RE);
  if (!data) throw new Error('page: no <script id="audit-data"> block (page format changed?)');
  const { rows, listed, published } = auditProjects(data[1], s.tiers);
  const candidates = [];
  for (const { slug, row } of rows) {
    const departments = departmentsOf(row.category ?? "");
    if (departments) candidates.push({ kind: KIND, key: projectKey(slug), departments, slug, row });
  }
  // The Audit is meant to be rebuilt weekly; an old one is still used, and said (R4, 10/12).
  const age = published ? Math.floor((now - Date.parse(`${published}T00:00:00Z`)) / DAY_MS) : null;
  const warnings = age === null ? ["Audit has no readable published date"]
    : age > s.maxAgeDays ? [`Audit is ${age} days old (published ${published}), older than ${s.maxAgeDays}`] : [];
  return { listed, candidates, warnings, info: `${listed} projects listed, ${rows.length} in tiers ${s.tiers.join("/")}, published ${published ?? "unknown"}` };
}
