#!/usr/bin/env node
// sf_evolve, V1 (SKILL-FACTORY.md §3.4, §5.2), dry only: lists the refresh jobs (a published factory skill whose upstream
// SKILL.md blob changed), applies the weekly cap across kinds, lists the improve and merge inputs as pending, and writes
// <out>/evolve-report.json. GitHub is only read (read-only token from the env var `evolve.tokenEnv`, if set); no model
// is called and nothing is drafted, published or recorded. A refresh job is later run as import-manual on the new blob
// then layers 1-6 with origin evolved (bin/factory.mjs): not in this version.
// Usage: node bin/evolve.mjs --published <published.jsonl> --out <dir> [--state <sources.jsonl>] [--config <factory.json>]
//          [--sources <sources.json>] [--kinds refresh,improve,merge] [--draft-report <file>] [--factory-report <file>]
//          [--log <evolve-log.jsonl>] [--mode dry]
//   --published  absent file: an empty list (said in the report). --state defaults to sources.json `stateFile`.
//   Exit: 0 done (or paused), 1 error, 2 usage; --mode publish is refused with 2 until §12 question 11 is settled.
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { buildReport, capWeek, doneThisWeek, improveInputs, isoWeek, KINDS, loadEvolveConfig, mergeInputs, publishedSkills,
  refreshJobs, upstreamKey, upstreamRefs } from "../lib/evolve.mjs";
import { expandHome } from "../lib/publish.mjs";
import { GITHUB_TOKEN_RE, loadFactoryConfig, loadSources } from "../lib/sources.mjs";
import { readState } from "../lib/state.mjs";
import { githubClient, mapLimit, repoInfo, skillFiles } from "../lib/upstream.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const message = (err, max = 200) => String(err?.message ?? err).replace(/\s+/g, " ").slice(0, max);
const USAGE = "usage: evolve.mjs --published <file> --out <dir> [--state <file>] [--config <file>] [--sources <file>] "
  + "[--kinds refresh,improve,merge] [--draft-report <file>] [--factory-report <file>] [--log <file>] [--mode dry]";

/**
 * The current SKILL.md blob of each upstream file, about three API calls per repository.
 * @returns {Promise<Map<string, { blob: string, commit: string }|{ gone: string }|{ error: string }>>} by upstreamKey
 */
export async function readUpstream(gh, refs, { ignore, concurrency }) {
  const byRepo = new Map();
  for (const r of refs) byRepo.set(r.repo, [...(byRepo.get(r.repo) ?? []), r.path]);
  const out = new Map();
  await mapLimit([...byRepo], concurrency, async ([repo, paths]) => {
    const all = (v) => paths.forEach((p) => out.set(upstreamKey(repo, p), v));
    try {
      const info = await repoInfo(gh, repo);
      if (info.missing) return all({ gone: "repository not found" });
      const { commit, skills } = await skillFiles(gh, info, { ignore });
      const at = new Map(skills.map((s) => [s.path, s.sha]));
      for (const p of paths) out.set(upstreamKey(repo, p), at.has(p) ? { blob: at.get(p), commit } : { gone: `no ${p} on branch ${info.defaultBranch}` });
    } catch (err) {
      all({ error: message(err) });
    }
  });
  return out;
}

/** A JSON report file, or null with a note when it is absent or unreadable. */
function readReport(file, notes) {
  if (!existsSync(file)) {
    notes.push(`${file}: absent`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    notes.push(`${file}: not readable (${message(err, 80)})`);
    return null;
  }
}

export async function run({ argv = process.argv.slice(2), env = process.env, fetch: f = fetch, log = console.log, error = console.error,
  now = Date.now(), root = ROOT } = {}) {
  let o;
  try {
    ({ values: o } = parseArgs({ args: argv, strict: true, options: {
      published: { type: "string" }, out: { type: "string" }, state: { type: "string" }, config: { type: "string" },
      sources: { type: "string" }, kinds: { type: "string" }, "draft-report": { type: "string" }, "factory-report": { type: "string" },
      log: { type: "string" }, mode: { type: "string", default: "dry" },
    } }));
  } catch (err) {
    error(`evolve: ${message(err)}\n${USAGE}`);
    return 2;
  }
  if (o.mode === "publish") {
    error("evolve: --mode publish is not available in V1 (dry only until SKILL-FACTORY.md §12 question 11 is settled)");
    return 2;
  }
  if (o.mode !== "dry") {
    error(`evolve: --mode dry\n${USAGE}`);
    return 2;
  }
  if (!o.published || !o.out) {
    error(`evolve: --published and --out are needed\n${USAGE}`);
    return 2;
  }
  let config;
  let sources;
  let evolve;
  try {
    config = loadFactoryConfig(resolve(o.config ?? join(root, "config/factory.json")));
    sources = loadSources(resolve(o.sources ?? join(root, "config/sources.json")));
    evolve = loadEvolveConfig(config.evolve);
  } catch (err) {
    error(`evolve: ${message(err)}`);
    return 1;
  }
  const kinds = o.kinds === undefined ? evolve.kinds : o.kinds.split(",").map((k) => k.trim());
  const off = kinds.filter((k) => !evolve.kinds.includes(k));
  if (!kinds.length || off.length) {
    error(`evolve: --kinds: some of ${evolve.kinds.join(", ")} (config evolve.kinds; known: ${KINDS.join(", ")})`);
    return 2;
  }
  if (existsSync(expandHome(config.pauseFile))) {
    log(`paused: ${config.pauseFile} exists, nothing looked at`);
    return 0;
  }

  const date = new Date(now).toISOString().slice(0, 10);
  const runTag = new Date(now).toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
  const notes = [];
  const publishedFile = resolve(o.published);
  if (!existsSync(publishedFile)) notes.push(`published file absent (${publishedFile}): empty list, nothing in scope`);
  const pub = readState(publishedFile);
  const stateFile = resolve(expandHome(o.state ?? sources.stateFile));
  if (!existsSync(stateFile)) notes.push(`sources state file absent (${stateFile}): no upstream origin known`);
  const state = readState(stateFile);
  if (pub.unreadable + state.unreadable) notes.push(`unreadable lines skipped: published ${pub.unreadable}, sources state ${state.unreadable}`);
  const published = publishedSkills(pub.lines, state.lines, { targets: Object.values(config.targets) });

  let upstream = new Map();
  const refs = kinds.includes("refresh") ? upstreamRefs(published) : [];
  if (refs.length) {
    const token = evolve.tokenEnv ? String(env[evolve.tokenEnv] ?? "").trim() : "";
    if (token && !GITHUB_TOKEN_RE.test(token)) {
      error(`evolve: $${evolve.tokenEnv} does not look like a GitHub token`);
      return 1;
    }
    if (!token) notes.push(`no read token${evolve.tokenEnv ? ` in $${evolve.tokenEnv}` : ""}: GitHub read anonymously (60 calls an hour)`);
    const gh = githubClient({ apiBase: sources.github.apiBase, rawBase: sources.github.rawBase, token: token || null,
      timeoutMs: sources.github.timeoutMs, fetchFn: f });
    upstream = await readUpstream(gh, refs, { ignore: sources.standaloneIgnore, concurrency: sources.github.concurrency });
  }
  const refresh = kinds.includes("refresh") ? refreshJobs(published, upstream) : { jobs: [], gone: [], skipped: [], unchanged: [] };

  const week = isoWeek(date);
  let already = 0;
  if (o.log) {
    const logFile = resolve(o.log);
    if (existsSync(logFile)) already = doneThisWeek(readState(logFile).lines, week);
    else notes.push(`evolve log absent (${logFile}): 0 changes counted this week`);
  }
  const slugs = new Set(published.filter((s) => s.factory).map((s) => s.slug));
  const improve = kinds.includes("improve") && o["draft-report"] ? improveInputs(readReport(resolve(o["draft-report"]), notes), slugs) : [];
  const merge = kinds.includes("merge") && o["factory-report"] ? mergeInputs(readReport(resolve(o["factory-report"]), notes), slugs) : [];
  // Only refresh makes jobs in V1; the cap already counts every kind, so improve and merge jobs join this list later.
  const cap = capWeek(refresh.jobs, { maxChangesPerWeek: evolve.maxChangesPerWeek, already });
  notes.push("dry run: nothing drafted, published or recorded; no model called");
  const report = buildReport({ run: runTag, date, kinds, config: evolve, already, refresh, cap, improve, merge, notes });
  mkdirSync(o.out, { recursive: true });
  writeFileSync(join(o.out, "evolve-report.json"), `${JSON.stringify(report, null, 2)}\n`);

  for (const j of cap.kept) log(`${"refresh".padEnd(10)} ${j.slug} -> ${j.target}: ${j.repo}/${j.path} ${j.from.slice(0, 12)} -> ${j.to.slice(0, 12)}`);
  for (const j of cap.over) log(`${"over cap".padEnd(10)} ${j.kind} ${j.slug} -> ${j.target}`);
  for (const g of refresh.gone) log(`${"gone".padEnd(10)} ${g.slug} -> ${g.target}: ${g.why}`);
  for (const s of refresh.skipped) log(`${"skipped".padEnd(10)} ${s.slug || "-"} -> ${s.target || "-"}: ${s.reason}`);
  log(`week ${week}: ${cap.kept.length} kept, ${cap.over.length} over the cap of ${evolve.maxChangesPerWeek} (${already} done); `
    + `${published.length} published, ${refresh.unchanged.length} unchanged; improve ${improve.length}, merge ${merge.length} pending`);
  for (const n of notes) log(`note: ${n}`);
  log(`report: ${join(o.out, "evolve-report.json")}`);
  return 0;
}

const isMain = () => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain()) {
  run().then((code) => {
    process.exitCode = code;
  }, (err) => {
    console.error(`evolve: ${message(err, 600)}`);
    process.exitCode = 1;
  });
}
