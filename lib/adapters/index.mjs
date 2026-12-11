// The source list of draft-skills (`sources` in config/sources.json): one entry per source, read by the adapter its
// `type` names. Another source of a type below is one more entry, no code; a new type is one module here plus a line
// in ADAPTERS. The shape follows the connector protocols in use elsewhere (check the config, read the records):
//   check(entry) -> [what is wrong]        its own keys (KEYS) only; the common ones are checked here
//   read(entry, ctx) -> { listed, candidates, info, warnings }
//     candidate: { kind: "project", key, departments, slug, row } or { kind: "doc", key, departments, record }, best first
// Everything common is here: id, schedule, department mapping, what earlier runs decided, counts, one failing source
// never stopping the others. An adapter only fetches and cuts.
import * as driveFiles from "./drive-files.mjs";
import * as driveKnowledge from "./drive-knowledge.mjs";
import * as githubDocs from "./github-docs.mjs";
import * as vercelAudit from "./vercel-audit.mjs";

export const ADAPTERS = { "vercel-audit": vercelAudit, "drive-knowledge": driveKnowledge, "drive-files": driveFiles, "github-docs": githubDocs };
const COMMON_KEYS = ["id", "type", "schedule", "departments"];
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const message = (err) => String(err?.message ?? err).replace(/\s+/g, " ").slice(0, 200);

function isRegex(v) {
  try {
    return typeof v === "string" && Boolean(v) && Boolean(new RegExp(v, "iu"));
  } catch {
    return false;
  }
}

/**
 * Throws naming the first bad entry. `departments`: [{ match, to }], the first `match` (a regular expression, case
 * ignored) found in the group the adapter gives a candidate (Audit category, file name, repo:path) wins; no match, no
 * candidate. `to`: department ids, exactly one for documents (the skill goes there), or "any" (projects: the drafter
 * chooses by what the department does). `schedule`: "every-run", "off", or the UTC week days of the runs reading it.
 */
export function checkSources(list) {
  const need = (ok, what) => {
    if (!ok) throw new Error(`sources: ${what}`);
  };
  need(Array.isArray(list), "sources must be a list");
  const ids = new Set();
  for (const [i, s] of list.entries()) {
    const at = `sources[${i}]`;
    need(s && typeof s === "object" && typeof s.id === "string" && ID_RE.test(s.id) && !ids.has(s.id), `${at}.id (a-z, 0-9 and -, unique)`);
    ids.add(s.id);
    need(typeof s.type === "string" && Object.hasOwn(ADAPTERS, s.type), `${at}.type: one of ${Object.keys(ADAPTERS).join(", ")}`);
    const adapter = ADAPTERS[s.type];
    const extra = Object.keys(s).find((k) => ![...COMMON_KEYS, ...adapter.KEYS].includes(k));
    need(!extra, `${at}.${extra}: not a key of type ${s.type}`);
    need(s.schedule === "every-run" || s.schedule === "off" || (Array.isArray(s.schedule) && s.schedule.length > 0 && s.schedule.every((d) => DAYS.includes(d))),
      `${at}.schedule: "every-run", "off" or week days (${DAYS.join(", ")})`);
    need(Array.isArray(s.departments) && s.departments.length > 0 && s.departments.every((d) => d && isRegex(d.match)
      && Object.keys(d).every((k) => ["match", "to"].includes(k))
      && (adapter.KIND === "doc" ? Array.isArray(d.to) && d.to.length === 1 : d.to === "any" || (Array.isArray(d.to) && d.to.length > 0))
      && (d.to === "any" || d.to.every((x) => typeof x === "string" && x))),
    `${at}.departments: [{ match, to }], ${adapter.KIND === "doc" ? "to: one department id" : "to: department ids or \"any\""}`);
    const bad = adapter.check(s, { isRegex });
    need(!bad.length, `${at}: ${bad[0]}`);
  }
  return list;
}

/**
 * Reads every source due on this run's day, one after the other.
 * @param {object[]} list checkSources' list
 * @param {{ keys: Map<string, { closed: boolean, inFlight: boolean, lastSelected?: object }>, departments: string[], now: number,
 *   fetchFn?: typeof fetch, drive?: () => Promise<object>, github?: () => object, githubFile?: Function, targets?: Record<string, string> }} ctx
 *   `drive`, `github`: opened by the first source that needs them
 * @returns {Promise<{ candidates: object[], report: object[] }>} open candidates in list order, ones drafted before and
 *   free again first; report: per source status, counts, open ones per department, warnings
 */
export async function readSources(list, ctx) {
  const day = DAYS[new Date(ctx.now).getUTCDay()];
  const candidates = [];
  const report = [];
  const seen = new Set();
  for (const s of list) {
    const row = { id: s.id, type: s.type, status: "read", listed: 0, candidates: 0, open: 0, closed: 0, inFlight: 0, unmapped: 0, departments: {}, info: "", warnings: [], error: null };
    report.push(row);
    if (s.schedule === "off" || (Array.isArray(s.schedule) && !s.schedule.includes(day))) {
      row.status = s.schedule === "off" ? "off" : "not-scheduled";
      continue;
    }
    const rules = s.departments.map((d) => ({ re: new RegExp(d.match, "iu"), to: d.to === "any" ? ctx.departments : d.to }));
    const departmentsOf = (group) => {
      const hit = rules.find((r) => r.re.test(String(group)));
      if (!hit) row.unmapped++;
      return hit?.to ?? null;
    };
    try {
      const unknown = rules.flatMap((r) => r.to).find((d) => !ctx.departments.includes(d));
      if (unknown) throw new Error(`departments: "${unknown}" is not a department id of factory.json`);
      const got = await ADAPTERS[s.type].read(s, { ...ctx, departmentsOf });
      row.listed = got.listed;
      row.info = got.info ?? "";
      row.warnings.push(...(got.warnings ?? []));
      const open = [];
      for (const c of got.candidates) {
        if (seen.has(c.key)) continue; // two sources may name the same project
        seen.add(c.key);
        row.candidates++;
        const st = ctx.keys.get(c.key);
        if (st?.closed) row.closed++;
        else if (st?.inFlight) row.inFlight++;
        else open.push({ ...c, source: s.id, retry: Boolean(st?.lastSelected), deferred: st?.last === "deferred" });
      }
      row.open = open.length;
      for (const c of open) if (c.kind === "doc") row.departments[c.departments[0]] = (row.departments[c.departments[0]] ?? 0) + 1;
      candidates.push(...open.filter((c) => c.retry), ...open.filter((c) => !c.retry));
    } catch (err) {
      [row.status, row.error] = ["error", message(err)];
    }
  }
  return { candidates, report };
}

/** The lines a run prints: one per source, then its warnings. */
export function sourceLines(report) {
  return report.flatMap((r) => {
    const head = `source ${r.id} (${r.type}): `;
    if (r.status === "error") return [`WARNING ${head}not read: ${r.error}`];
    if (r.status !== "read") return [`${head}${r.status === "off" ? "off" : "not scheduled today"}`];
    const by = Object.entries(r.departments).map(([d, n]) => `${d} ${n}`).join(", ");
    return [`${head}${r.candidates} candidates, ${r.open} open, ${r.closed} closed, ${r.inFlight} in flight${r.unmapped ? `, ${r.unmapped} without a department rule` : ""}`
      + `${by ? `; open by department: ${by}` : ""}${r.info ? `; ${r.info}` : ""}`, ...r.warnings.map((w) => `WARNING ${w}`)];
  });
}
