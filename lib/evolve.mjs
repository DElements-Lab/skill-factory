// sf_evolve, V1 (SKILL-FACTORY.md §3.4, §5.2): find the work, apply the weekly cap, build evolve-report.json. Dry only:
// nothing here drafts, publishes or records, and no model is called. Kinds:
// - refresh: a factory skill drawn from a GitHub SKILL.md whose blob on the default branch is no longer the released one;
// - improve, merge: their inputs (change requests of draft-skills, complement pairs of factory.mjs) are only listed.
//   The core of V2 is bin/improve-skill.mjs (lib/improve.mjs), run by hand per input; V3 is not written.
// Scope: only skills in the factory's published.jsonl (lib/publish.mjs: { date, slug, repo: target, tag }). That file
// holds no origin, so the upstream file of each comes from the "released" outcome line select-skills' state file
// (lib/state.mjs) holds for the same slug and target. A skill imported by hand has no such line and is never refreshed.
import { VIDEO_RE } from "./links.mjs";
import { SLUG_RE } from "./skillfile.mjs";
import { ISSUE_RE } from "./state.mjs";
import { parseSlug, PATH_RE, SHA_RE } from "./upstream.mjs";

export const KINDS = ["refresh", "improve", "merge"];
const ENV_RE = /^[A-Z_][A-Z0-9_]{0,63}$/;
const DAY_MS = 86_400_000;

/**
 * config/factory.json `evolve`, checked at the edge. Throws "config: evolve.<what>".
 * @param {unknown} e
 * @returns {{ maxChangesPerWeek: number, maxDiffRatio: number, winMargin: number, kinds: string[], tokenEnv: string|null }}
 */
export function loadEvolveConfig(e) {
  const need = (cond, what) => {
    if (!cond) throw new Error(`config: evolve.${what}`);
  };
  need(e !== null && typeof e === "object" && !Array.isArray(e), "{...} is needed by sf_evolve");
  need(Number.isInteger(e.maxChangesPerWeek) && e.maxChangesPerWeek >= 0 && e.maxChangesPerWeek <= 50, "maxChangesPerWeek: 0-50");
  need(typeof e.maxDiffRatio === "number" && e.maxDiffRatio > 0 && e.maxDiffRatio <= 1, "maxDiffRatio: a share in (0, 1]");
  need(e.winMargin === undefined || (typeof e.winMargin === "number" && e.winMargin >= 0 && e.winMargin <= 1), "winMargin: a score gain in [0, 1]");
  need(Array.isArray(e.kinds) && e.kinds.length > 0 && e.kinds.every((k) => KINDS.includes(k)) && new Set(e.kinds).size === e.kinds.length,
    `kinds: one or more of ${KINDS.join(", ")}, each once`);
  need(e.tokenEnv === undefined || (typeof e.tokenEnv === "string" && ENV_RE.test(e.tokenEnv)), "tokenEnv: an environment variable name");
  return { maxChangesPerWeek: e.maxChangesPerWeek, maxDiffRatio: e.maxDiffRatio, winMargin: e.winMargin ?? 0.05, kinds: [...e.kinds], tokenEnv: e.tokenEnv ?? null };
}

/** ISO 8601 week of a "YYYY-MM-DD" date, "YYYY-Www"; null when the date does not parse. */
export function isoWeek(date) {
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(String(date)) ? Date.parse(`${date}T00:00:00Z`) : NaN;
  if (Number.isNaN(ms)) return null;
  const thursday = ms + (3 - ((new Date(ms).getUTCDay() + 6) % 7)) * DAY_MS; // the week's Thursday names its year
  const year = new Date(thursday).getUTCFullYear();
  const jan4 = Date.UTC(year, 0, 4);
  const firstThursday = jan4 + (3 - ((new Date(jan4).getUTCDay() + 6) % 7)) * DAY_MS;
  return `${year}-W${String(1 + Math.round((thursday - firstThursday) / (7 * DAY_MS))).padStart(2, "0")}`;
}

/** Where a released skill came from, from its outcome line (lib/state.mjs outcomeLines); "manual" without one. */
function originOf(l) {
  if (!l) return { kind: "manual" };
  if ([l.repo, l.path, l.blob].every((v) => typeof v === "string")) {
    try {
      parseSlug(l.repo);
    } catch {
      return { kind: "unknown" };
    }
    return PATH_RE.test(l.path) && SHA_RE.test(l.blob) ? { kind: "repo", repo: l.repo.toLowerCase(), path: l.path, blob: l.blob } : { kind: "unknown" };
  }
  if (typeof l.video === "string" && VIDEO_RE.test(l.video)) return { kind: "video" };
  if (typeof l.issue === "string" && ISSUE_RE.test(l.issue)) return { kind: "issue" };
  return { kind: "unknown" };
}

/**
 * The published skills, latest line per target and slug, each with its origin. `factory` is false for a line whose slug
 * is not a skill name or whose repo is not one of the factory's targets: such a line is reported, never acted on.
 * @param {object[]} publishedLines published.jsonl lines
 * @param {object[]} stateLines select-skills' state file lines (its "released" outcomes name the upstream file)
 * @param {{ targets: string[] }} o target repos of config/factory.json
 * @returns {{ slug: string, target: string, date: string|null, tag: string|null, factory: boolean,
 *   origin: { kind: "repo"|"video"|"issue"|"manual"|"unknown", repo?: string, path?: string, blob?: string }|null }[]}
 */
export function publishedSkills(publishedLines, stateLines, { targets }) {
  const repos = new Set(targets);
  const skills = new Map();
  for (const l of publishedLines) {
    const slug = String(l.slug ?? "").slice(0, 64);
    const target = String(l.repo ?? "").slice(0, 100);
    skills.set(`${target}|${slug}`, { slug, target, date: typeof l.date === "string" ? l.date : null, tag: typeof l.tag === "string" ? l.tag : null,
      factory: SLUG_RE.test(slug) && repos.has(target), origin: null });
  }
  const released = new Map();
  for (const l of stateLines) {
    if (l.kind === "outcome" && l.result === "released" && typeof l.name === "string" && typeof l.target === "string") released.set(`${l.target}|${l.name}`, l);
  }
  for (const [key, s] of skills) s.origin = s.factory ? originOf(released.get(key)) : null;
  return [...skills.values()];
}

export const upstreamKey = (repo, path) => `${repo}|${path}`;

/** The upstream files to read: one per factory skill drawn from GitHub. */
export function upstreamRefs(published) {
  const refs = new Map();
  for (const s of published) if (s.factory && s.origin?.kind === "repo") refs.set(upstreamKey(s.origin.repo, s.origin.path), { repo: s.origin.repo, path: s.origin.path });
  return [...refs.values()];
}

/**
 * Refresh jobs: a factory skill from GitHub whose SKILL.md blob on the default branch differs from the released one.
 * A file or repository gone upstream is reported, never a job; so is one that could not be read.
 * @param {ReturnType<typeof publishedSkills>} published
 * @param {Map<string, { blob: string, commit: string }|{ gone: string }|{ error: string }>} upstream by upstreamKey
 */
export function refreshJobs(published, upstream) {
  const jobs = [];
  const gone = [];
  const skipped = [];
  const unchanged = [];
  for (const s of published) {
    const who = { slug: s.slug, target: s.target };
    if (!s.factory) {
      skipped.push({ ...who, reason: "not a factory record" });
      continue;
    }
    if (s.origin?.kind !== "repo") {
      skipped.push({ ...who, reason: `origin ${s.origin?.kind ?? "unknown"}: no upstream file to follow` });
      continue;
    }
    const { repo, path, blob } = s.origin;
    const now = upstream.get(upstreamKey(repo, path));
    if (!now) skipped.push({ ...who, reason: "upstream not read" });
    else if ("error" in now) skipped.push({ ...who, reason: `upstream unreadable: ${now.error}` });
    else if ("gone" in now) gone.push({ ...who, repo, path, blob, why: now.gone });
    else if (now.blob === blob) unchanged.push(who);
    else jobs.push({ kind: "refresh", ...who, repo, path, from: blob, to: now.blob, commit: now.commit });
  }
  return { jobs, gone, skipped, unchanged };
}

/** Changes already released this ISO week, any kind, from an evolve log (JSON lines { date, kind, slug, result }). */
export function doneThisWeek(logLines, week) {
  return logLines.filter((l) => KINDS.includes(l.kind) && l.result === "released" && isoWeek(l.date) === week).length;
}

/** At most `maxChangesPerWeek` changes a week, counted across kinds: jobs keep their order, the rest go over the cap. */
export function capWeek(jobs, { maxChangesPerWeek, already = 0 }) {
  const room = Math.max(0, maxChangesPerWeek - already);
  return { kept: jobs.slice(0, room), over: jobs.slice(room) };
}

/** Change requests of a draft-report.json (`intake.improve`): issue and slug only, `published` when the slug is in scope. */
export function improveInputs(draftReport, publishedSlugs) {
  const list = Array.isArray(draftReport?.intake?.improve) ? draftReport.intake.improve : [];
  return list.filter((x) => typeof x?.issue === "string" && ISSUE_RE.test(x.issue) && typeof x.slug === "string" && SLUG_RE.test(x.slug))
    .map((x) => ({ issue: x.issue, slug: x.slug, published: publishedSlugs.has(x.slug) }));
}

/** Merge pairs of a factory-report.json (`merge`): two skill names, `published` when both are in scope. */
export function mergeInputs(factoryReport, publishedSlugs) {
  const list = Array.isArray(factoryReport?.merge) ? factoryReport.merge : [];
  return list.filter((x) => [x?.skill, x?.with].every((v) => typeof v === "string" && SLUG_RE.test(v)))
    .map((x) => ({ skill: x.skill, with: x.with, published: publishedSlugs.has(x.skill) && publishedSlugs.has(x.with) }));
}

/** evolve-report.json. `mode` is always "dry" in V1. */
export function buildReport({ run, date, kinds, config, already, refresh, cap, improve, merge, notes }) {
  const on = (k) => kinds.includes(k);
  return {
    run, date, week: isoWeek(date), mode: "dry",
    limits: { maxChangesPerWeek: config.maxChangesPerWeek, maxDiffRatio: config.maxDiffRatio, doneThisWeek: already },
    kinds: {
      refresh: on("refresh") ? { found: refresh.jobs.length, kept: cap.kept.filter((j) => j.kind === "refresh").length,
        over: cap.over.filter((j) => j.kind === "refresh").length, unchanged: refresh.unchanged.length, gone: refresh.gone.length,
        skipped: refresh.skipped.length } : "off",
      improve: on("improve") ? { inputs: improve.length, status: "listed only: bin/improve-skill.mjs grades a challenger per input, not run by sf_evolve yet" } : "off",
      merge: on("merge") ? { inputs: merge.length, status: "pending V3: listed only, nothing merged" } : "off",
    },
    jobs: cap.kept, overCap: cap.over, gone: refresh.gone, skipped: refresh.skipped,
    pending: { improve, merge }, notes,
  };
}
