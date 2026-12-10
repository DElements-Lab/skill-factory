#!/usr/bin/env node
// Loop A, second source: knowledge skills drafted from library videos that link no repository ("long" records with a
// real transcript), and from "new" factory requests filed as issues (lib/issues.mjs), which come first. One turn per video on the OpenClaw agent `draft.agent` (no tools, a session of its own) returns a
// JSON card that lib/draft.mjs checks; a fixed template renders SKILL.md, which then goes through layers 1 and 3
// (import-manual as a generated skill) and 1b (duplicates) and lands in <out> for factory.mjs (layers 4-6), laid out
// like select-skills output. A card about one of the company's own systems ("upgrade") becomes a written evaluation,
// never a skill. Nothing is pushed.
// Usage: node bin/draft-skills.mjs --out <new-or-empty-dir> [--record] [--library <file>] [--sources <json>] [--config <json>]
//   --record   remember every video decided here in the state file (factory.mjs --publish adds what it decided about
//              the drafted skills) and add upgrade evaluations to draft.evaluationsFile. Default: dry run, the AI turns
//              run and their results stay in <out>
//   --library  read the library from a local file instead of Drive (tests, offline checks)
//   --backend  openclaw (default) or model: Harness Cloud, the drafter is the model API of `models` in factory.json
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadRules, scanText } from "../lib/checks.mjs";
import { findDuplicates } from "../lib/dedup.mjs";
import { layer1c, loadVocab } from "../lib/graph.mjs";
import { DRAFT_STATUS, DRAFTED, draftTurn, evaluationLine, pickRecords, renderSkill, renderUpgradeCandidates, sourceName, sourceOf, sourceText,
  validateDraftConfig } from "../lib/draft.mjs";
import { issueRecord, pickIssues } from "../lib/issues.mjs";
import { modelRunner } from "../lib/model.mjs";
import { cliRunner, workspaceOf } from "../lib/openclaw.mjs";
import { docFiles, docParts, docRecord, interleave } from "../lib/docs.mjs";
import { docSection, duplicateSection, issueSection, plainCreator, plainReason, projectSection, videoSection } from "../lib/provenance.mjs";
import { auditProjects, projectRecord } from "../lib/projects.mjs";
import { loadRejected } from "../lib/checks.mjs";
import { expandHome } from "../lib/publish.mjs";
import { buildCorpus, dailyRoom, importInGroups, loadFactoryConfig, loadLibraryOrNone, loadReadToken, loadSources, preflightImport,
  readGithubFile } from "../lib/sources.mjs";
import { appendLines, candidateStates, docKey, issueKey, outcomeLines, projectKey, readState, videoKey } from "../lib/state.mjs";
import { githubClient, licenceGate, repoInfo } from "../lib/upstream.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// Turns that fail one after the other are an outage (gateway, model), not the videos' fault: the run stops, and the
// failures of that streak are not recorded, so the videos keep their error count.
const OUTAGE_STREAK = 2;
// Audit projects looked at per run (licence, rejected list, README), at most this many per drafting try, before giving
// up on finding `projects.maxTries` that pass layer 1: each costs two or three GitHub reads, no AI.
const PROJECT_CHECKS_PER_TRY = 3;
const DAY_MS = 86_400_000;
const die = (msg, code = 1) => {
  console.error(`ERROR ${msg}`);
  process.exit(code);
};
const option = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const message = (err, max = 200) => String(err?.message ?? err).replace(/\s+/g, " ").slice(0, max);
const keyOf = (record) => (record.issue ? issueKey(record.issue) : record.project ? projectKey(record.project)
  : record.doc ? docKey(record.doc) : videoKey(record.videoId));

const out = option("--out");
if (!out || out.startsWith("--")) die("usage: draft-skills.mjs --out <dir> [--record] [--library <file>] [--sources <file>] [--config <file>] [--backend openclaw|model]", 2);
const backend = option("--backend") ?? "openclaw";
if (!["openclaw", "model"].includes(backend)) die("--backend: openclaw or model", 2);
if (existsSync(out) && readdirSync(out).length) die(`output directory is not empty: ${out}`, 2);
const configPath = resolve(option("--config") ?? join(ROOT, "config/factory.json"));
let config;
let sources;
let draft;
try {
  config = loadFactoryConfig(configPath);
  // What each department needs is half of the drafter's prompt: without it every video would look like "none".
  if (!Object.keys(config.targets).every((t) => typeof config.departments?.[t] === "string")) throw new Error("config: departments needs a line for every target");
  sources = loadSources(resolve(option("--sources") ?? join(ROOT, "config/sources.json")));
  draft = validateDraftConfig(sources.draft, { otherFiles: [sources.stateFile, config.stateFile] });
  if (draft.projects?.departments?.some((d) => typeof config.departments[d] !== "string")) throw new Error("draft.projects.departments: not all department ids");
} catch (err) {
  die(message(err));
}
const recordState = process.argv.includes("--record");
const libraryFile = option("--library");
const now = Date.now();
const date = new Date(now).toISOString().slice(0, 10);
const runTag = new Date(now).toISOString().replace(/[-:T.Z]/g, "").slice(0, 14); // lib/state.mjs SELECT_RUN_RE
const work = join(out, "work");
mkdirSync(work, { recursive: true });

try {
  // 1. The library, live, and what earlier runs of either source decided.
  // Without the library (unreadable, in the trash) only the factory issues are drafted, with a warning.
  const { records, duplicateIds, buckets, drive, missing } = await loadLibraryOrNone(sources, libraryFile);
  if (missing) console.log(`WARNING library not used: ${missing}; factory issues only`);
  const stateFile = expandHome(sources.stateFile);
  const state = readState(stateFile);
  const known = candidateStates(state.lines, { ...sources.select, today: date });
  const { inFlight, paused, room } = dailyRoom(config, known.keys, date);
  // A video gives at most one skill, so drafting no more videos than the day's room never stages more than the
  // factory may still release; nothing while paused.
  const limit = Math.min(draft.maxPerRun, room);
  // Factory requests first: a colleague asked for them and the label approved them. Videos get the room left.
  let intake = null;
  if (sources.intake && !paused) {
    const token = sources.github.tokenFile ? loadReadToken(sources.github.tokenFile, config.git.tokenFile ?? "") : null;
    intake = await pickIssues(githubClient({ ...sources.github, token }), { ...sources.intake, maxPerRun: Math.min(sources.intake.maxPerRun, limit) },
      { owner: config.owner, keys: known.keys });
  }
  const requests = (intake?.picked ?? []).map((x) => ({ record: issueRecord(x), retry: x.retry }));
  // Then projects the Audit rates (R1/R5, 10/12): tried best first until one becomes a skill or `maxTries` turns are
  // spent. An Audit that cannot be read is a warning: requests and videos go on.
  let projects = null;
  let gh = null;
  if (draft.projects && !paused && limit > requests.length) {
    projects = { counts: null, rows: [], checked: 0, error: null, published: null, stale: null };
    try {
      const token = sources.github.tokenFile ? loadReadToken(sources.github.tokenFile, config.git.tokenFile ?? "") : null;
      gh = githubClient({ ...sources.github, token });
      const { body } = await readGithubFile({ ...sources.github, token, maxBytes: sources.drive.maxBytes }, draft.projects.github, draft.projects.path, draft.projects.ref);
      Object.assign(projects, auditProjects(body.toString("utf8"), { tiers: draft.projects.tiers, keys: known.keys }));
      // A run for some departments only (night of 10/12): Audit categories near their work, and projects an earlier
      // such run deferred (their skill was for a department that had enough) wait for a run without the restriction.
      const cats = draft.projects.categories;
      const deps = draft.projects.departments;
      const before = projects.rows.length;
      projects.rows = projects.rows.filter(({ slug, row }) => (!cats || cats.includes(row.category))
        && !(deps && known.keys.get(projectKey(slug))?.last === "deferred"));
      projects.skipped = before - projects.rows.length;
      // R4: the Audit is meant to be rebuilt weekly; an old one is still used, and said (runs.jsonl, the digest).
      const age = projects.published ? Math.floor((now - Date.parse(`${projects.published}T00:00:00Z`)) / DAY_MS) : null;
      if (draft.projects.maxAgeDays && (age === null || age > draft.projects.maxAgeDays)) {
        projects.stale = age === null ? "Audit has no readable published date" : `Audit is ${age} days old (published ${projects.published}), older than ${draft.projects.maxAgeDays}`;
      }
    } catch (err) {
      projects.error = message(err);
    }
  }
  const rejected = loadRejected(readFileSync(resolve(ROOT, config.rejectedFile), "utf8"), config.rejectedFile);
  /** Layer 1 on one project and what the drafter reads: the Audit notes and the README at the default branch's head. */
  const projectInput = async (slug, row) => {
    if (rejected.has(slug)) return { refused: "on the rejected list" };
    const info = await repoInfo(gh, slug);
    if (!info.missing && [info.slug, ...(info.forkOf ?? [])].some((r) => rejected.has(r))) return { refused: "it or its parent is on the rejected list" };
    const gate = licenceGate(info, { licences: sources.licences, maxIdleDays: sources.maxIdleDays, now });
    if (gate) return { refused: gate };
    const branch = await gh.api(`/repos/${info.fullName}/branches/${encodeURIComponent(info.defaultBranch)}`);
    const commit = branch?.commit?.sha;
    if (typeof commit !== "string") throw new Error("default branch not readable");
    const readme = await gh.api(`/repos/${info.fullName}/readme?ref=${commit}`);
    const text = readme?.content ? Buffer.from(readme.content, readme.encoding === "base64" ? "base64" : "utf8").toString("utf8") : "";
    return { record: projectRecord({ slug, row, info, commit, readme: text.slice(0, draft.projects.maxReadmeChars) }) };
  };
  // Then the departments' own documents (10/12): each part a turn, its skill for the department owning the repo. A
  // source whose target is not that repo's in factory.json is a config error; an unreadable repo is a warning.
  let docs = null;
  if (draft.docs && draft.docs.maxTries > 0 && !paused && limit > requests.length) {
    docs = { parts: [], open: 0, closed: 0, inFlight: 0, errors: [] };
    const token = sources.github.tokenFile ? loadReadToken(sources.github.tokenFile, config.git.tokenFile ?? "") : null;
    gh ??= githubClient({ ...sources.github, token });
    const byTarget = new Map();
    for (const s of draft.docs.sources) {
      if (config.targets[s.target] !== s.repo) throw new Error(`docs: target ${s.target} does not publish to ${s.repo}`);
      try {
        const ref = draft.docs.ref ?? "main";
        const branch = await gh.api(`/repos/${draft.docs.owner}/${s.repo}/branches/${encodeURIComponent(ref)}`);
        const commit = branch?.commit?.sha;
        if (typeof commit !== "string") throw new Error("branch not readable");
        const tree = await gh.api(`/repos/${draft.docs.owner}/${s.repo}/git/trees/${commit}?recursive=1`);
        for (const path of docFiles(tree?.tree ?? [], { paths: s.paths, minChars: draft.docs.minChars })) {
          const { body } = await readGithubFile({ ...sources.github, token, maxBytes: sources.drive.maxBytes }, `${draft.docs.owner}/${s.repo}`, path, commit);
          const parts = docParts(body.toString("utf8"), draft.docs);
          parts.forEach((lines, i) => {
            const record = docRecord({ owner: draft.docs.owner, repo: s.repo, path, n: i + 1, of: parts.length, commit, target: s.target, lines });
            const st = known.keys.get(docKey(record.doc));
            if (st?.closed) docs.closed++;
            else if (st?.inFlight) docs.inFlight++;
            else {
              docs.open++;
              if (!byTarget.has(s.target)) byTarget.set(s.target, []);
              byTarget.get(s.target).push({ record, retry: Boolean(st?.lastSelected) });
            }
          });
        }
      } catch (err) {
        docs.errors.push(`${s.repo}: ${message(err, 200)}`);
      }
    }
    docs.parts = interleave([...byTarget.values()].map((g) => g.sort((a, b) => Number(b.retry) - Number(a.retry))));
  }
  const { picked: videos, counts } = draft.videos === false ? { picked: [], counts: { open: 0, closed: 0, inFlight: 0, noTranscript: 0 } }
    : pickRecords(records, known.keys, { maxPerRun: Math.max(0, limit - requests.length) });

  // 2. Layer 2: one drafting turn per request, project and video.
  const results = [];
  let corpus = [];
  let outage = null;
  let runner = null;
  const rules = loadRules(readFileSync(resolve(ROOT, config.rulesFile), "utf8"));
  if (requests.length || projects?.rows.length || docs?.parts.length || videos.length) {
    // Before any AI turn, so a wrong token, corpus folder, import-manual config (routing, rules, rejected list) or agent
    // stops the run while nothing is spent or recorded.
    if (sources.corpus.targetRepos) loadReadToken(sources.github.tokenFile, config.git.tokenFile ?? "");
    preflightImport({ work, configPath, origin: "generated" });
    corpus = await buildCorpus({ sources, config, work, keys: known.keys });
    // A missing model key or config stops here too, before any turn.
    runner = backend === "model" ? modelRunner(config.models, [[draft.agent, "drafter"]]) : cliRunner();
    const workspace = await workspaceOf(runner, draft.agent);
    const template = readFileSync(resolve(ROOT, draft.prompt), "utf8");
    const turns = join(work, "turns");
    mkdirSync(turns, { recursive: true });
    let streak = [];
    /** One drafting turn; false once turns fail in a row (an outage): the rest of the run is skipped. */
    const turnOf = async ({ record, retry }) => {
      const turn = await draftTurn(runner, {
        agent: draft.agent, workspace, thinking: draft.thinking, template, record, runTag, dir: turns,
        maxTranscriptChars: draft.maxTranscriptChars, quoteMinWords: draft.quoteMinWords, maxCopiedWords: draft.maxCopiedWords,
        components: draft.components, departments: config.departments,
      });
      const x = { key: keyOf(record), record, retry, ...turn };
      results.push(x);
      streak = x.status === DRAFT_STATUS.turn ? [...streak, x] : [];
      if (streak.length < OUTAGE_STREAK) return true;
      outage = `${streak.length} drafting turns failed in a row (last: ${x.errors[0] ?? "no detail"}); the rest of the run is skipped`;
      for (const s of streak) s.notRecorded = true;
      return false;
    };
    let going = true;
    for (const r of requests) if (!(going = await turnOf(r))) break;
    let projectSkills = 0;
    if (going && projects?.rows.length) {
      let tries = 0;
      for (const { slug, row, retry } of projects.rows) {
        if (projectSkills >= limit - requests.length || tries >= draft.projects.maxTries || projects.checked >= PROJECT_CHECKS_PER_TRY * draft.projects.maxTries) break;
        projects.checked++;
        const stub = { videoId: null, issue: null, project: slug, title: slug, creator: "", language: "unknown", transcript: [] };
        const base = { key: projectKey(slug), retry, card: null, errors: [], tools: [], reply: "", cut: false };
        let input;
        try {
          input = await projectInput(slug, row);
        } catch (err) {
          results.push({ ...base, record: stub, status: "error-project-read", reason: message(err) });
          continue;
        }
        if (input.refused) {
          results.push({ ...base, record: stub, status: "refused-project-layer1", reason: input.refused });
          continue;
        }
        tries++;
        if (!(going = await turnOf({ record: input.record, retry }))) break;
        const last = results.at(-1);
        if (last.status === DRAFTED && draft.projects.departments && !draft.projects.departments.includes(last.card.skill.department)) {
          [last.status, last.reason] = ["deferred-department-full", `for ${last.card.skill.department}, not one of ${draft.projects.departments.join(", ")} this run`];
        }
        if (last.status === DRAFTED) projectSkills++;
      }
    }
    let docSkills = 0;
    if (going && docs?.parts.length) {
      let tries = 0;
      for (const d of docs.parts) {
        if (projectSkills + docSkills >= limit - requests.length || tries >= draft.docs.maxTries) break;
        tries++;
        if (!(going = await turnOf(d))) break;
        if (results.at(-1).status === DRAFTED) docSkills++;
      }
    }
    const videoRoom = Math.max(0, limit - requests.length - projectSkills - docSkills);
    if (going) for (const v of videos.slice(0, videoRoom)) if (!(going = await turnOf(v))) break;
  }

  // 3-5 work on files only. If one of them fails, the skills of this run are errors (drafted again later) and the
  // videos already decided above are still reported and recorded, so their AI turns are not spent for nothing.
  const drafted = results.filter((x) => x.status === DRAFTED);
  const report = [];
  let stageError = null;
  try {
    // 3. Layers 1 and 3 by import-manual, as generated skills (a link outside github.com refuses them).
    for (const x of drafted) Object.assign(x, { name: x.card.skill.name, text: renderSkill(x.card.skill), label: sourceName(x.record) });
    if (drafted.length) importInGroups(drafted, { work, configPath, origin: "generated" });
    // A project's skill goes to the department the drafter chose by what it does (R2), not by the routing table; the
    // table's answer is kept for the report, and factory.mjs notes a reviewer who would route it elsewhere.
    for (const x of drafted.filter((y) => y.record.project && y.status === "staged")) {
      x.tableTarget = x.target ?? null;
      x.target = x.card.skill.department;
    }
    // A document's skill goes to the department owning the document, whatever the routing table says.
    for (const x of drafted.filter((y) => y.record.doc && y.status === "staged")) {
      x.tableTarget = x.target ?? null;
      x.target = x.record.target;
    }

    // 4. Layer 1b: duplicates of the department repos, the skills on this Mac, earlier selections and each other.
    const staged = drafted.filter((x) => x.status === "staged");
    const dup = findDuplicates(staged.map((x) => ({ key: x.key, name: x.slug, description: x.card.skill.description, blob: null,
      where: sourceText(x.record) })), corpus, sources.dedup);
    for (const x of staged) {
      const d = dup.get(x.key);
      x.similar = d.similar;
      if (d.duplicate) [x.status, x.reason] = ["refused-duplicate", d.duplicate];
    }
    // Layer 1c: the closest skills by structure, before the model layers of factory.mjs spend a turn on it.
    const near = layer1c(staged.filter((x) => x.status === "staged").map((x) => ({ key: x.key, name: x.slug,
      description: x.card.skill.description, text: x.text, where: sourceText(x.record) })), corpus, sources.dedup, loadVocab());
    for (const [key, n] of near) {
      const x = staged.find((y) => y.key === key);
      x.neighbours = n.neighbours;
      if (n.duplicate) [x.status, x.reason] = ["refused-duplicate", n.duplicate];
    }

    // 5. What factory.mjs reads: report.json and one folder per skill, PROVENANCE.md naming the video (not its words).
    // The creator is library text written into an installed file: plain characters only, and layer 3 on it.
    const scanOpts = { origin: "generated", rules, allowedCodeLanguages: config.allowedCodeLanguages };
    for (const x of staged.filter((y) => y.status === "staged")) {
      const dir = join(out, x.target ?? "unrouted", "skills", config.autoGroup, x.slug);
      cpSync(x.stagedDir, dir, { recursive: true });
      const creator = plainCreator(x.record.creator);
      const creatorOk = creator && !scanText(creator, scanOpts).fails.length;
      // The drafter's reason for the department is model text written into an installed file: plain characters, layer 3.
      const why = x.record.project ? plainReason(x.card.reason) : "";
      const whyOk = why && !scanText(why, scanOpts).fails.length;
      const section = x.record.issue ? issueSection : x.record.project ? projectSection : x.record.doc ? docSection : videoSection;
      appendFileSync(join(dir, "PROVENANCE.md"), section(x.record, x.card.skill, { run: runTag, agent: draft.agent, creator: creatorOk ? creator : null,
        why: whyOk ? why : null }) + duplicateSection(x.similar, sources.dedup.duplicateAt));
      x.status = "selected";
      report.push({ ...x.layer3, target: x.target ?? null, status: "staged", dir: relative(resolve(out), dir).replace(/\\/g, "/"),
        source: { ...sourceOf(x.record), ...(x.record.project ? { commit: x.record.commit, licence: x.record.licence } : {}),
          ...(x.record.doc ? { commit: x.record.commit } : {}), selectRun: runTag }, similar: x.similar, neighbours: x.neighbours ?? [] });
    }
  } catch (err) {
    stageError = message(err, 600);
    for (const x of drafted.filter((y) => ["staged", "selected", DRAFTED].includes(y.status))) [x.status, x.reason] = ["error-staging", stageError];
    report.length = 0; // nothing of a half-staged run goes to the factory
  }
  writeFileSync(join(out, "report.json"), `${JSON.stringify({ date, drafts: "draft-skills", models: runner?.models?.() ?? { backend }, results: report }, null, 2)}\n`);

  // 6. The run report stays on this Mac: quotes, reasons and raw replies are here only, never next to a skill.
  const evaluations = results.filter((x) => x.status === DRAFT_STATUS.upgrade).map((x) => evaluationLine(x.card, x.record, { date, run: runTag }));
  const funnel = {};
  for (const x of results) funnel[x.status] = (funnel[x.status] ?? 0) + 1;
  writeFileSync(join(out, "draft-report.json"), `${JSON.stringify({
    date, run: runTag, record: recordState, drive, library: { records: records.length, buckets, duplicateIds },
    state: { unreadableLines: state.unreadable, ignoredLines: known.ignored, inFlight }, pick: counts, paused, room, limit,
    corpus: corpus.length, funnel, outage, stageError, evaluations,
    projects: projects && { counts: projects.counts, checked: projects.checked, error: projects.error, published: projects.published, stale: projects.stale,
      ...(projects.skipped ? { skipped: projects.skipped } : {}) },
    docs: docs && { open: docs.open, closed: docs.closed, inFlight: docs.inFlight, errors: docs.errors },
    intake: intake && { counts: intake.counts, picked: intake.picked.map((x) => x.issue), skipped: intake.skipped, errors: intake.errors,
      improve: intake.improve.map((x) => ({ issue: x.issue, slug: x.slug, title: x.title, url: x.url, urgency: x.urgency, createdAt: x.createdAt })),
      tools: intake.tools.map((x) => ({ issue: x.issue, title: x.title, url: x.url, urgency: x.urgency, createdAt: x.createdAt })) },
    videos: results.map((x) => ({
      ...sourceOf(x.record), title: x.record.title, creator: x.record.creator, retry: x.retry, status: x.status, recorded: recordState && !x.notRecorded,
      reason: x.reason ?? null, slug: x.slug ?? null, target: x.target ?? null, tableTarget: x.tableTarget, kind: x.card?.kind ?? null, why: x.card?.reason ?? null,
      errors: x.errors, tools: x.tools, cut: x.cut, steps: x.card?.skill?.steps ?? null, upgrade: x.card?.upgrade ?? null,
      similar: x.similar ?? null, neighbours: x.neighbours ?? null, reply: x.reply,
    })),
  }, null, 2)}\n`);

  // 7. --record: evaluations first, so a video recorded as an upgrade always has its evaluation.
  if (recordState) {
    if (evaluations.length) {
      const evaluationsFile = expandHome(draft.evaluationsFile);
      appendLines(evaluationsFile, evaluations);
      const upgradeReport = expandHome(draft.upgradeReport);
      mkdirSync(dirname(upgradeReport), { recursive: true });
      writeFileSync(upgradeReport, renderUpgradeCandidates(readState(evaluationsFile).lines, { generated: date }));
    }
    const selected = results.filter((x) => x.status === "selected").map((x) => ({
      kind: "candidate", date, run: runTag, status: "selected", ...sourceOf(x.record), name: x.slug,
      description: x.card.skill.description.slice(0, 300), target: x.target ?? null,
    }));
    // No `selectRun` on these: this run selected none of them, and an outcome naming a run that did not select the
    // video would be read as a late answer to that run and skipped (lib/state.mjs), so its error would never count.
    const decided = outcomeLines(results.filter((x) => x.status !== "selected" && !x.notRecorded).map((x) => ({
      slug: x.slug ?? x.card?.skill?.name, status: x.status, target: x.target, source: sourceOf(x.record),
    })), { date, run: runTag });
    appendLines(stateFile, [...selected, ...decided.lines]);
    if (decided.skipped.length) console.log(`not recorded, source fields malformed: ${decided.skipped.join(", ")}`);
  }

  console.log(`library: ${records.length} records (repo ${buckets.repo}, long ${buckets.long}, short ${buckets.short})`
    + `${drive ? ` from Drive "${drive.name}" modified ${drive.modifiedTime}` : ` from ${libraryFile}`}`);
  console.log(`long videos: ${counts.open} open, ${counts.closed} closed, ${counts.inFlight} in flight, ${counts.noTranscript} without readable transcript lines`);
  if (intake) {
    console.log(`requests: ${intake.counts.open} new open, ${intake.counts.closed} closed, ${intake.counts.inFlight} in flight, `
      + `${intake.picked.length} drafted, ${intake.improve.length} change requests, ${intake.tools.length} tool requests, ${intake.skipped.length} skipped`);
    for (const r of intake.improve) console.log(`${"improve".padEnd(24)} ${r.issue} ${r.slug}: left for sf_evolve`);
    for (const r of intake.tools) console.log(`${"tool-request".padEnd(24)} ${r.issue}: left for sf_tool_ci (T1)`);
    for (const r of intake.skipped) console.log(`${"skipped-request".padEnd(24)} ${r.issue}: ${r.reason}`);
  }
  if (docs) {
    console.log(`department documents: ${docs.open} parts open, ${docs.closed} closed, ${docs.inFlight} in flight`);
    for (const e of docs.errors) console.log(`WARNING document source not read: ${e}`);
  }
  if (projects) {
    const c = projects.counts;
    console.log(projects.error ? `WARNING Audit projects not used: ${projects.error}`
      : `${projects.stale ? `WARNING ${projects.stale}\n` : ""}Audit projects: ${c.listed} listed, ${c.tier} in tiers ${draft.projects.tiers.join("/")}, ${c.closed} closed, ${c.inFlight} in flight; ${projects.skipped ? `${projects.skipped} outside this run's categories or deferred; ` : ""}${projects.checked} looked at`);
  }
  if (paused) console.log(`paused: ${config.pauseFile} exists, nothing drafted`);
  const badLines = state.unreadable + known.ignored;
  console.log(`${inFlight} selections on their way to the factory; daily room ${room}, run limit ${limit}; corpus ${corpus.length} existing skills`
    + `${badLines ? `; ${badLines} state lines unreadable or unknown` : ""}`);
  for (const x of results) {
    const detail = x.reason ?? (x.errors.join("; ") || (x.tools.length ? `tools called: ${x.tools.join(", ")}` : ""));
    console.log(`${x.status.padEnd(24)} ${x.record.issue ?? x.record.project ?? x.record.doc ?? x.record.videoId}${x.slug ? ` ${x.slug} -> ${x.target ?? "unrouted"}` : ""}${detail ? `: ${detail}` : ""}${x.retry ? " (again)" : ""}`);
  }
  const recorded = results.filter((x) => !x.notRecorded).length;
  console.log(recordState ? `recorded ${recorded} videos in ${sources.stateFile}${evaluations.length ? `, ${evaluations.length} evaluations in ${draft.evaluationsFile}` : ""}`
    : "dry run: state not recorded (add --record)");
  // Exit 1 so the scheduled run reports it; what could be decided is already reported and recorded.
  if (outage) console.error(`WARNING ${outage}`);
  // A request repository the token cannot read is reported, not fatal: the videos and the other repositories go on.
  for (const e of intake?.errors ?? []) console.error(`WARNING intake ${e.repo}: ${e.error}`);
  if (stageError) console.error(`WARNING staging failed, this run stages nothing: ${stageError}`);
  if (outage || stageError) process.exitCode = 1;
} catch (err) {
  die(message(err, 600));
}
