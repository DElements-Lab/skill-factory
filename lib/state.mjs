// State of Loop A in one JSON-lines file, append only. select-skills --record adds a "candidate" line for each GitHub
// skill it selects, draft-skills one for each library video or factory issue it drafts from; factory.mjs --publish adds an "outcome" line
// for each of those skills it decided on. What a candidate is now (closed, on its way to the factory, or free to be
// selected again) is worked out when reading, never edited in place.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { VIDEO_RE } from "./links.mjs";
import { parseSlug, PATH_RE, SHA_RE } from "./upstream.mjs";

const DAY_MS = 86_400_000;
const isProject = (v) => {
  try {
    return typeof v === "string" && Boolean(parseSlug(v));
  } catch {
    return false;
  }
};
/** A select-skills run id: its start time, UTC, yyyymmddhhmmss. */
export const SELECT_RUN_RE = /^\d{14}$/;
/** A department document part (lib/docs.mjs): "owner/repo:path#n", owner/repo lower case. */
export const DOC_RE = /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9._-]{1,100}:[A-Za-z0-9._/-]{1,300}\.md#[1-9]\d{0,3}$/;
/** A factory issue (lib/issues.mjs): "owner/repo#number", lower case. */
export const ISSUE_RE = /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9._-]{1,100}#[1-9]\d{0,8}$/;

/**
 * Factory status -> outcome, first match wins. "released" and "refused" close a candidate for good; "deferred" (daily
 * limit, pause switch) lets select-skills pick it again on the next run; anything else is an "error", picked again until
 * `select.maxErrors` of them: a status this table does not know, a failed review turn or publish, and "staged" (the run
 * stopped before deciding). A dry run decides nothing.
 */
const OUTCOMES = [
  [/^ready-dry-run$/, null],
  [/^released$/, "released"],
  [/^(refused-.+|skipped-already-in-repo)$/, "refused"],
  [/^(deferred-.+|paused)$/, "deferred"],
];
const FINAL = new Set(["released", "refused"]);
const RESULTS = new Set([...FINAL, "deferred", "error"]);

/** @returns {"released"|"refused"|"deferred"|"error"|null} */
export function outcomeOf(status) {
  const hit = OUTCOMES.find(([re]) => re.test(String(status)));
  return hit ? hit[1] : "error";
}

/** One skill file of one upstream commit. The owner/repo is lower case: GitHub names are case-insensitive. */
export function stateKey(repo, path, blob) {
  return `${String(repo).toLowerCase()}|${path}|${blob}`;
}

/** One video of the library. The key holds no content hash: a record edited after it was decided is not drafted again. */
export function videoKey(video) {
  return `video|${video}`;
}

/** One factory issue. Like a video, no content hash: an issue edited after it was decided is not drafted again. */
export function issueKey(issue) {
  return `issue|${String(issue).toLowerCase()}`;
}

/** One GitHub project the Audit rates (lib/projects.mjs), "owner/repo" lower case. Like a video, no content hash. */
export function projectKey(project) {
  return `project|${String(project).toLowerCase()}`;
}

/** One part of a department document (lib/docs.mjs). Like a video, no content hash. */
export function docKey(doc) {
  return `doc|${doc}`;
}

/** Keys of upstream files (select-skills), as opposed to videos, issues, Audit projects and documents (draft-skills). */
export const isFileKey = (key) => !/^(video|issue|project|doc)\|/.test(key);

/** What a state line is about: an upstream file (repo, path, blob), a library video or a factory issue; null for none. */
function lineKey(l) {
  if ([l.repo, l.path, l.blob].every((v) => typeof v === "string")) return stateKey(l.repo, l.path, l.blob);
  if (l.repo == null && typeof l.video === "string" && VIDEO_RE.test(l.video)) return videoKey(l.video);
  if (l.repo == null && typeof l.issue === "string" && ISSUE_RE.test(l.issue)) return issueKey(l.issue);
  if (l.repo == null && isProject(l.project)) return projectKey(l.project);
  if (l.repo == null && typeof l.doc === "string" && DOC_RE.test(l.doc)) return docKey(l.doc);
  return null;
}

/** JSON lines. A line that is not a JSON object is counted and reported, never trusted. */
export function readState(file) {
  if (!existsSync(file)) return { lines: [], unreadable: 0 };
  const lines = [];
  let unreadable = 0;
  for (const raw of readFileSync(file, "utf8").split("\n").filter((l) => l.trim())) {
    let line;
    try {
      line = JSON.parse(raw);
    } catch {
      line = null;
    }
    if (line && typeof line === "object" && !Array.isArray(line)) lines.push(line);
    else unreadable++;
  }
  return { lines, unreadable };
}

/** Appends objects as JSON lines, starting on a new line if an earlier writer was cut off mid-line. */
export function appendLines(file, objects) {
  if (!objects.length) return;
  mkdirSync(dirname(file), { recursive: true });
  const before = existsSync(file) ? readFileSync(file, "utf8") : "";
  appendFileSync(file, `${before && !before.endsWith("\n") ? "\n" : ""}${objects.map((o) => JSON.stringify(o)).join("\n")}\n`);
}

/**
 * Where each candidate stands, from the lines in file order.
 * - closed: an outcome "released" or "refused" (for good), or `maxErrors` errors. Errors close it only until
 *   `errorCooldownDays` after the latest one (`reopensOn`): a gateway or GitHub outage must not shut a good skill out for
 *   ever. It then gets one more try, and one more error closes it for another cooldown. An error whose date does not parse
 *   has no cooldown end, so it keeps the candidate closed whatever the other errors' dates.
 * - inFlight: selected, no outcome since, and selected less than `inFlightDays` ago: its copy waits in an earlier
 *   output for the factory, so it is not selected again and uses up the day's room.
 * - lost: selected `inFlightDays` ago or more (or on a date that does not parse) with no outcome. It counts as one
 *   error, so a skill that makes every factory run stop before it records anything is closed after `maxErrors` tries.
 * - anything else that was selected before (deferred, error, lost) is free: select-skills puts it first next run.
 * An outcome names the select run it answers (`selectRun`); a late outcome for an older copy still closes the candidate
 * when final, but cannot free the newer copy that is on its way. A line with an unknown kind, result or key fields is
 * skipped and counted in `ignored`.
 * @returns {{ keys: Map<string, { lastSelected: object|null, final: string|null, errors: number, inFlight: boolean,
 *   closed: boolean, reopensOn: string|null, last: string|null }>, ignored: number }}
 */
export function candidateStates(lines, { maxErrors, inFlightDays, errorCooldownDays, today }) {
  const keys = new Map();
  let ignored = 0;
  const noteError = (s, date) => {
    s.errors++;
    const ms = Date.parse(`${date}T00:00:00Z`);
    s.lastErrorMs = Math.max(s.lastErrorMs ?? -Infinity, Number.isNaN(ms) ? Infinity : ms); // no usable date: no cooldown end
  };
  for (const l of lines) {
    const known = (l.kind === "candidate" && l.status === "selected") || (l.kind === "outcome" && RESULTS.has(l.result));
    const key = known ? lineKey(l) : null;
    if (!key) {
      ignored++;
      continue;
    }
    if (!keys.has(key)) keys.set(key, { lastSelected: null, final: null, errors: 0, waiting: false, lastErrorMs: null, last: null });
    const s = keys.get(key);
    if (l.kind === "candidate") {
      if (s.waiting) noteError(s, s.lastSelected.date); // the earlier selection never got an outcome: lost
      [s.lastSelected, s.waiting] = [l, true];
      continue;
    }
    if (FINAL.has(l.result)) s.final ??= l.result;
    const stale = l.selectRun && s.lastSelected?.run && l.selectRun !== s.lastSelected.run;
    if (stale) continue;
    [s.waiting, s.last] = [false, l.result];
    if (l.result === "error") noteError(s, l.date ?? s.lastSelected?.date);
  }
  const todayMs = Date.parse(`${today}T00:00:00Z`);
  for (const s of keys.values()) {
    const age = (todayMs - Date.parse(`${s.lastSelected?.date}T00:00:00Z`)) / DAY_MS;
    const recent = age < inFlightDays; // false for a date that does not parse: lost, not on its way for ever
    if (s.waiting && !recent) noteError(s, s.lastSelected?.date);
    const reopens = s.lastErrorMs === null ? Infinity : s.lastErrorMs + errorCooldownDays * DAY_MS;
    const errorsClose = s.errors >= maxErrors && !(todayMs >= reopens);
    s.reopensOn = errorsClose && !s.final && Number.isFinite(reopens) ? new Date(reopens).toISOString().slice(0, 10) : null;
    s.closed = Boolean(s.final) || errorsClose;
    s.inFlight = !s.closed && s.waiting && recent;
    delete s.waiting;
    delete s.lastErrorMs;
  }
  return { keys, ignored };
}

/** State key fields of a staged candidate: its GitHub file (`upstream`), library video or factory issue (`source`). Throws on bad ones. */
function keyFields(c) {
  const from = c.upstream ?? c.source;
  if (from.selectRun !== undefined && !SELECT_RUN_RE.test(from.selectRun)) throw new Error("bad select run");
  if (c.upstream) {
    const { repo, path, blob } = c.upstream;
    parseSlug(repo);
    if (!PATH_RE.test(path) || !SHA_RE.test(blob)) throw new Error("bad upstream");
    return { repo: repo.toLowerCase(), path, blob };
  }
  if (typeof c.source.issue === "string" && ISSUE_RE.test(c.source.issue)) return { issue: c.source.issue };
  if (isProject(c.source.project)) return { project: c.source.project.toLowerCase() };
  if (typeof c.source.doc === "string" && DOC_RE.test(c.source.doc)) return { doc: c.source.doc };
  if (typeof c.source.video !== "string" || !VIDEO_RE.test(c.source.video)) throw new Error("bad source");
  return { video: c.source.video };
}

/**
 * The outcome lines factory.mjs appends for the candidates select-skills staged (`upstream`) or draft-skills drafted
 * (`source`). Skills imported by hand have neither and get none; a dry run gets none. Fields are checked here, at the
 * boundary, because report.json sits in a working directory.
 * @param {{ slug: string, status: string, target?: string|null, tag?: string,
 *   upstream?: { repo: string, path: string, blob: string, selectRun?: string },
 *   source?: { video?: string, issue?: string, selectRun?: string } }[]} candidates
 * @returns {{ lines: object[], skipped: string[] }}
 */
export function outcomeLines(candidates, { date, run }) {
  const lines = [];
  const skipped = [];
  for (const c of candidates) {
    const result = outcomeOf(c.status);
    if (!(c.upstream || c.source) || !result) continue;
    let at;
    try {
      at = keyFields(c);
    } catch {
      skipped.push(c.slug);
      continue;
    }
    const { selectRun } = c.upstream ?? c.source;
    lines.push({ kind: "outcome", date, run, ...at, ...(selectRun ? { selectRun } : {}), name: c.slug,
      status: c.status, result, target: c.target ?? null, ...(c.tag ? { tag: c.tag } : {}) });
  }
  return { lines, skipped };
}
