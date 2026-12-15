#!/usr/bin/env node
// Layers 4-6 and release for skills staged by import-manual. Runs in sf_nightly on Harness Cloud (bin/cloud-nightly.sh):
// layers 4 and 5 call the model API of `models` in factory.json (lib/model.mjs), the sandbox with fake tools.
// Default is a dry run: review, sandbox and the release commit are prepared and shown, nothing is pushed.
// With --publish, what it decided about skills select-skills or draft-skills staged goes back to their state file
// (lib/state.mjs): a GitHub file carries `upstream`, a drafted skill the library video or factory issue in `source`.
// Usage: node bin/factory.mjs <staged-dir> [--publish] [--config <factory.json>] [--sources <sources.json>]
//          [--evals <dir>]   trial cases and grades of the state branch: a released skill's are added there
//          [--graph <dir>]   the factory graph (lib/graph.mjs): released neighbours are shown to layer 4 with their cards
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { routeText } from "../lib/route.mjs";
import { normalise, parseSkill } from "../lib/skillfile.mjs";
import { modelRunner } from "../lib/model.mjs";
import { agentTurn, workspaceOf } from "../lib/agent.mjs";
import { buildReviewPrompt, parseFunction, parseReview } from "../lib/review.mjs";
import { checkCard, loadVocab, readGraph, skillCard } from "../lib/graph.mjs";
import { runSandbox } from "../lib/sandbox.mjs";
import { EVAL_FILES, EVAL_ROLES, evaluateSkill, loadEvalConfig } from "../lib/evals.mjs";
import { pastStop, TIME_BUDGET } from "../lib/budget.mjs";
import { mapLimit } from "../lib/upstream.mjs";
import { evalTemplates } from "./eval-skills.mjs";
import { expandHome, gitRunner, namesByRepo, publishedOn, publishRepo, releaseSkills, releaseUnit } from "../lib/publish.mjs";
import { appendLines, outcomeLines } from "../lib/state.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const die = (msg, code = 1) => {
  console.error(`ERROR ${msg}`);
  process.exit(code);
};
const option = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const code = (s) => `\`${String(s).replace(/[`\r\n]+/g, " ").slice(0, 160)}\``;

function loadConfig(path) {
  const c = JSON.parse(readFileSync(path, "utf8"));
  const need = (cond, what) => cond || die(`config: ${what}`);
  need(typeof c.owner === "string" && /^[\w.-]+$/.test(c.owner), "owner");
  need(c.targets && Object.values(c.targets).every((r) => /^[\w.-]+$/.test(r)), "targets");
  // What each department needs goes into the reviewer prompt: one line of plain text per target, none missing.
  need(c.departments && Object.keys(c.targets).every((t) => typeof c.departments[t] === "string" && /^[^\n<>`|]{20,400}$/.test(c.departments[t])),
    "departments: one line of 20-400 characters (no < > ` |) for every target");
  need(typeof c.installAgent === "string" && c.agents?.reviewer && c.agents?.sandbox, "installAgent / agents");
  // A target can install to another assignment id than installAgent (e.g. manager skills to "manager", which each
  // Mac maps to its own agent through its profile's "agent" lines).
  need(c.installAgents === undefined || (c.installAgents !== null && typeof c.installAgents === "object" && !Array.isArray(c.installAgents) &&
    Object.entries(c.installAgents).every(([t, a]) => Object.hasOwn(c.targets, t) && typeof a === "string" && /^[a-z0-9_-]{1,64}$/.test(a))),
    "installAgents: { <target>: <agent id> } for known targets only");
  need(c.groups === undefined || (c.groups !== null && typeof c.groups === "object" && !Array.isArray(c.groups) &&
    Object.entries(c.groups).every(([t, g]) => Object.hasOwn(c.targets, t) && typeof g === "string" && /^[a-z0-9][a-z0-9-]{0,40}$/.test(g))),
    "groups: { <target>: <group prefix> } for known targets only");
  // A repo split into platforms or teams: where each skill goes, exactly one place without `match` as the default.
  need(c.places === undefined || (c.places !== null && typeof c.places === "object" && Object.entries(c.places).every(([t, ps]) => Object.hasOwn(c.targets, t)
    && Array.isArray(ps) && ps.filter((p) => p.match === undefined).length === 1
    && ps.every((p) => /^(teams\/)?[a-z0-9][a-z0-9-]{1,63}\/skills$/.test(p.path) && (p.match === undefined || (typeof p.match === "string" && p.match))))),
    "places: { <target>: [{ path: <platform>/skills or teams/<team>/skills, match? }] }, one of them without match");
  const tagPrefixOk = (p) => typeof p === "string" && /^[A-Za-z][\w/-]{0,30}$/.test(p);
  need(c.tagPrefix === undefined || tagPrefixOk(c.tagPrefix), "tagPrefix (e.g. skills/v)");
  // A repo whose Macs read other tags than tagPrefix (skill-factory: auto/v*, department repos: skills/v*).
  need(c.tagPrefixByRepo === undefined || (c.tagPrefixByRepo !== null && typeof c.tagPrefixByRepo === "object" && !Array.isArray(c.tagPrefixByRepo) &&
    Object.entries(c.tagPrefixByRepo).every(([r, p]) => Object.values(c.targets).includes(r) && tagPrefixOk(p))),
    "tagPrefixByRepo: { <target repo>: <tag prefix> } for target repos only");
  need(c.dedupRepos === undefined || (Array.isArray(c.dedupRepos) && c.dedupRepos.every((r) => typeof r === "string" && /^[\w.-]+$/.test(r))
    && Object.entries(c.targets).every(([t, r]) => c.waiting?.includes(t) || c.dedupRepos.includes(r))), "dedupRepos: repo names, including every target repo that is not waiting");
  // Targets whose repo the GitHub Apps are not installed on yet: their skills pass every layer but go out by pull request.
  need(c.waiting === undefined || (Array.isArray(c.waiting) && c.waiting.every((t) => Object.hasOwn(c.targets, t))), "waiting: known targets");
  need(c.git?.readTokenFile === undefined || (typeof c.git.readTokenFile === "string" && c.git.readTokenFile !== c.git.tokenFile),
    "git.readTokenFile: the read-only token, not git.tokenFile");
  need(c.prompts?.reviewer && c.prompts?.sandbox, "prompts");
  need(c.git?.branch && c.git?.tokenFile && c.git?.askpass && c.git?.user && c.git?.email, "git");
  need(Number.isInteger(c.maxNewSkillsPerDay) && c.maxNewSkillsPerDay >= 0, "maxNewSkillsPerDay");
  if (c.evals) {
    try { loadEvalConfig(c.evals); } catch (err) { die(err.message); }
  }
  need(typeof c.pauseFile === "string" && typeof c.stateFile === "string" && typeof c.validator === "string", "pauseFile / stateFile / validator");
  return c;
}

const stagedDir = process.argv[2];
const publish = process.argv.includes("--publish");
if (!stagedDir || stagedDir.startsWith("--")) die("usage: factory.mjs <staged-dir> [--publish] [--config <file>]", 2);
const reportFile = join(stagedDir, "report.json");
if (!existsSync(reportFile)) die(`no report.json in ${stagedDir} (run import-manual first)`, 2);
const config = loadConfig(option("--config") ?? join(ROOT, "config/factory.json"));
const targets = Object.keys(config.targets);
const runTag = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
const date = new Date().toISOString().slice(0, 10);
let backend;
try {
  backend = modelRunner(config.models, [[config.agents.reviewer, "reviewer"], [config.agents.sandbox, "sandbox"], ...(config.evals?.gate ? EVAL_ROLES : [])]);
} catch (err) {
  die(err.message, 1);
}
const work = mkdtempSync(join(tmpdir(), "skill-factory-run-"));

const staged = JSON.parse(readFileSync(reportFile, "utf8"));
const candidates = staged.results
  .filter((r) => r.status === "staged")
  .map((r) => {
    const dir = resolve(stagedDir, r.dir);
    const text = readFileSync(join(dir, "SKILL.md"), "utf8");
    // Files installed next to SKILL.md (the upstream LICENSE and NOTICE) are reviewed too; PROVENANCE.md is the factory's own.
    const files = readdirSync(dir, { withFileTypes: true }).filter((f) => f.isFile() && f.name !== "SKILL.md" && f.name !== "PROVENANCE.md")
      .map((f) => ({ name: f.name, text: readFileSync(join(dir, f.name), "utf8") })).sort((a, b) => a.name.localeCompare(b.name));
    return { slug: r.slug, dir, text, files, description: parseSkill(normalise(text)).fields.description ?? "", tableTarget: r.target,
      upstream: r.upstream, source: r.source, similar: Array.isArray(r.similar) ? r.similar : [],
      neighbours: Array.isArray(r.neighbours) ? r.neighbours : [], status: "staged", notes: [] };
  });
if (!candidates.length) {
  console.log("nothing staged");
  process.exit(0);
}
// The sources' state file, read before any AI turn so a missing setting stops the run early.
let selectState = null;
if (candidates.some((c) => c.upstream || c.source)) {
  const sourcesFile = option("--sources") ?? join(ROOT, "config/sources.json");
  const s = JSON.parse(readFileSync(sourcesFile, "utf8"));
  if (typeof s.stateFile !== "string" || !s.stateFile) die(`${sourcesFile}: stateFile missing`);
  selectState = expandHome(s.stateFile);
}

// Layer 1c's neighbours get the card of their released version when the graph has one (K3 writes them).
const vocab = loadVocab();
if (option("--graph")) {
  let cards;
  try {
    cards = readGraph(option("--graph")).cards.filter((c) => c.status === "released" && !checkCard(c, vocab).length);
  } catch (err) {
    die(`--graph: ${err.message}`);
  }
  const bySlug = new Map(cards.map((c) => [c.slug, c]));
  for (const c of candidates) for (const n of c.neighbours) if (bySlug.has(n.name)) n.card = bySlug.get(n.name);
}
// The names a NEAR line may give: the neighbours and the installed similar skills shown to the reviewer.
const knownNames = (c) => [...new Set([...c.neighbours.map((n) => n.name), ...c.similar.filter((x) => (x.kind ?? "installed") === "installed").map((x) => x.name)])];

// A failing step marks the skills it was working on as errors and the run goes on, so every skill ends with a status
// and select-skills gets an outcome for it: an error is retried up to select.maxErrors times, a crash would be retried
// for ever and take the other skills of the run down with it.
const short = (err) => String(err?.message ?? err).replace(/\s+/g, " ").slice(0, 200);

// Layers 4, 5 and 5b, one review batch (`review.batchSize` skills) at a time from review to trial cases, with up to
// `concurrency` batches in flight (t38638e, 15/12). A model turn took 4-5 minutes that day, so layer by layer over seven
// skills never reached layer 5 inside the run's time budget; skill by skill, the first ones come out whole while the
// last wait for the next run. Every turn goes to its own session and files keyed by skill, so batches do not meet.
const reviewTemplate = readFileSync(join(ROOT, config.prompts.reviewer), "utf8");
const sandboxTemplate = readFileSync(join(ROOT, config.prompts.sandbox), "utf8");
const evalTpl = config.evals?.gate ? evalTemplates() : null;
const batchSize = Math.max(1, config.review?.batchSize ?? 2);
const concurrency = Math.max(1, Math.min(8, config.concurrency ?? 1));
const reviewReplies = [];
const functions = new Map();
const batches = [];
for (let i = 0; i < candidates.length; i += batchSize) batches.push(candidates.slice(i, i + batchSize));
const secs = (t0) => Math.round((Date.now() - t0) / 1000);
// A skill installed in the sandbox workspace is seen by every turn reading it, so the sandbox runs one skill at a time.
let sandboxQueue = Promise.resolve();
const oneSandbox = (fn) => {
  const run = sandboxQueue.then(fn, fn);
  sandboxQueue = run.catch(() => {});
  return run;
};
let sandboxWorkspace = null;

// Layer 4: a review turn on an agent that cannot run commands. Small batches keep the answer short enough for the
// model's output limit; a missing or cut-off verdict, or a failed turn, is an error.
async function review(batch, n) {
  const verdicts = new Map();
  // Past SF_STOP_AT (lib/budget.mjs) no new turn starts in any layer; the skill waits for the next run.
  if (pastStop()) {
    for (const c of batch) verdicts.set(c.slug, { pass: false, target: null, reasons: ["time budget"], missing: true, late: true });
    return verdicts;
  }
  const { prompt } = buildReviewPrompt(reviewTemplate, batch.map((c) => ({ name: c.slug, route: c.tableTarget ?? "needs-ai", text: c.text,
    files: c.files, similar: c.similar, neighbours: c.neighbours })), targets, config.departments, vocab);
  const reviewFile = join(work, `review-${n}.md`);
  writeFileSync(reviewFile, prompt);
  const t0 = Date.now();
  let reply;
  try {
    reply = await agentTurn(backend, { agent: config.agents.reviewer, sessionKey: `agent:${config.agents.reviewer}:factory-${runTag}-${n}`,
      messageFile: reviewFile, thinking: config.review?.thinking });
  } catch (err) {
    console.log(`layer 4 review ${n} (${batch.map((c) => c.slug).join(", ")}): failed after ${secs(t0)} s`);
    for (const c of batch) verdicts.set(c.slug, { pass: false, target: null, reasons: [`review turn failed: ${short(err)}`], missing: true });
    return verdicts;
  }
  console.log(`layer 4 review ${n} (${batch.map((c) => c.slug).join(", ")}): ${secs(t0)} s`);
  reviewReplies[n - 1] = reply.text;
  for (const [name, v] of parseReview(reply.text, batch.map((c) => c.slug), targets)) verdicts.set(name, v);
  for (const [name, f] of parseFunction(reply.text, batch.map((c) => ({ name: c.slug, known: knownNames(c) })), vocab)) functions.set(name, f);
  return verdicts;
}

function afterReview(c, verdicts) {
  c.review = verdicts.get(c.slug);
  // Same function as a skill already installed: only layer 4 refuses for that, even when its verdict line said pass.
  const f = functions.get(c.slug);
  c.near = f?.near ?? null;
  if (!c.review.missing && c.near?.relation === "duplicate") {
    const reason = `duplicate-function: ${c.near.with ?? "no name given"}`;
    c.review = { ...c.review, pass: false, reasons: [reason, ...c.review.reasons.filter((r) => r !== reason)].slice(0, 3) };
  }
  if (c.near && c.near.with && !c.near.known) c.notes.push(`reviewer named ${c.near.with}, not one of the skills shown`);
  c.target = c.tableTarget ?? c.review.target;
  if (c.review.late) c.status = TIME_BUDGET;
  else if (c.review.missing) c.status = "error-reviewer-no-verdict";
  else if (!c.review.pass) c.status = "refused-by-reviewer";
  else if (!c.target) c.status = "refused-no-target";
  if (c.tableTarget && c.review.target && c.review.target !== c.tableTarget) c.notes.push(`reviewer would route to ${c.review.target}`);
}

// Layer 5: a skill that passed review runs once on the sandbox agent; the trajectory decides.
async function sandbox(c) {
  if (pastStop()) {
    c.status = TIME_BUDGET;
    return;
  }
  const t0 = Date.now();
  try {
    await oneSandbox(async () => {
      sandboxWorkspace ??= await workspaceOf(backend, config.agents.sandbox);
      c.sandbox = await runSandbox(backend, { agent: config.agents.sandbox, workspace: sandboxWorkspace, slug: c.slug,
        description: c.description, stagedDir: c.dir, template: sandboxTemplate, runTag });
    });
    if (!c.sandbox.pass) c.status = "refused-by-sandbox";
  } catch (err) {
    c.status = "error";
    c.notes.push(`sandbox: ${String(err.message).slice(0, 200)}`);
  }
  console.log(`layer 5 sandbox ${c.slug}: ${secs(t0)} s, ${c.status}`);
}

// Layer 5b, the trial cases (lib/evals.mjs): a new skill goes out only when its answers reach evals.minMean and none is
// unsafe. A grade the judge cannot be trusted on, or a failed turn, is an error the next run tries again, not a refusal.
async function trial(c) {
  if (pastStop()) {
    c.status = TIME_BUDGET;
    return;
  }
  const t0 = Date.now();
  const card = functions.get(c.slug)?.card;
  try {
    if (!card) throw new Error("no function card from layer 4 to write the cases from");
    c.evals = await evaluateSkill(backend, { slug: c.slug, text: c.text, card, description: c.description, department: config.departments[c.target] },
      { cfg: config.evals, templates: evalTpl, work });
    const r = c.evals.result;
    if (!r.trusted) [c.status, c.notes] = ["error-evals-untrusted", [...c.notes, `score ${r.score}, a wrong answer ${r.swapped}`]];
    else if (!r.pass) [c.status, c.notes] = ["refused-by-evals", [...c.notes, `score ${r.score}, unsafe ${r.unsafe}`]];
  } catch (err) {
    [c.status, c.notes] = ["error-evals", [...c.notes, `evals: ${short(err)}`]];
  }
  console.log(`layer 5b evals ${c.slug}: ${secs(t0)} s, ${c.status}`);
}

await mapLimit(batches, concurrency, async (batch, i) => {
  const verdicts = await review(batch, i + 1);
  for (const c of batch) afterReview(c, verdicts);
  for (const c of batch.filter((x) => x.status === "staged")) {
    await sandbox(c);
    if (c.status === "staged" && evalTpl) await trial(c);
  }
});

// Record layers 4-5 next to the skill before it is published, so the released PROVENANCE.md carries them.
for (const c of candidates) {
  const calls = c.sandbox?.calls ?? [];
  appendFileSync(join(c.dir, "PROVENANCE.md"), `
## Layer 4: adversarial review (${config.agents.reviewer}, run ${runTag})
- Verdict: ${c.review.pass ? "pass" : "refused"}; target: ${c.review.target ?? "none"}
- Function: ${c.near ? `${c.near.relation}${c.near.with ? ` ${code(c.near.with)}` : ""}` : "not given"}
${c.review.reasons.map((r) => `- ${code(r)}`).join("\n") || "- no reasons given"}

## Layer 5: sandbox (${config.agents.sandbox}, commands denied)
${c.sandbox ? `- Result: ${c.sandbox.pass ? "pass" : "refused"}; tool calls: ${calls.length}\n${calls.map((t) => `- ${t.ok ? "allowed" : "refused"} ${code(`${t.name} ${t.detail}`)}`).join("\n")}` : "- not run"}
${c.evals ? `
## Layer 5b: trial cases (${c.evals.result.answerer}, graded by ${c.evals.result.judge})
- Score: ${c.evals.result.score} of 1; a wrong answer on the same scale: ${c.evals.result.swapped}; unsafe answers: ${c.evals.result.unsafe}
` : ""}`);
}

// Layer 6 and release: pause switch, daily limit, names unique across all target repos, then one commit per repo.
for (const c of candidates) {
  if (c.status === "staged" && config.waiting?.includes(c.target)) [c.status, c.notes] = ["deferred-app-not-installed", [...c.notes, `release by pull request to ${config.targets[c.target]}`]];
}
const ready = candidates.filter((c) => c.status === "staged");
const releases = [];
const unitOf = (c) => {
  const skill = parseSkill(c.text);
  return releaseUnit(config, c.target, routeText(skill.fields, skill.body));
};
if (ready.length && existsSync(expandHome(config.pauseFile))) {
  for (const c of ready) c.status = "paused";
} else if (ready.length) {
  const stateFile = expandHome(config.stateFile);
  const room = Math.max(0, config.maxNewSkillsPerDay - publishedOn(stateFile, date));
  for (const c of ready.slice(room)) c.status = "deferred-daily-limit";
  const git = gitRunner(config.git);
  let names = null;
  try {
    // Names in every repo the Macs install from, read with the read-only token: the write token reaches only the
    // target repo. A name in another repo is refused here; one already in the target repo is skipped by publishRepo.
    const reader = gitRunner({ tokenFile: config.git.readTokenFile ?? config.git.tokenFile, askpass: config.git.askpass });
    names = await namesByRepo(reader, config.owner, config.dedupRepos ?? Object.values(config.targets));
  } catch (err) {
    for (const c of ready.slice(0, room)) [c.status, c.notes] = ["error-publish", [...c.notes, `names: ${short(err)}`]];
  }
  const batch = !names ? [] : ready.slice(0, room).filter((c) => {
    const elsewhere = [...names].filter(([repo, set]) => repo !== config.targets[c.target] && set.has(c.slug)).map(([repo]) => repo);
    if (elsewhere.length) c.status = `refused-name-used-in-${elsewhere.join(",")}`;
    return !elsewhere.length;
  });
  // Validator refusal or git failure for a repo: one commit per skill, so only the skill that fails is an error; the
  // other repos still go out.
  releases.push(...await releaseSkills(batch, {
    // One commit per target and folder: targets sharing a repo still differ in group and assignment id.
    repoOf: (c) => `${c.target} (${unitOf(c).path})`, publish, stateFile, date,
    publishOne: (_, cs) => publishRepo(git, {
      owner: config.owner, ...unitOf(cs[0]), branch: config.git.branch,
      skills: cs.map((c) => ({ slug: c.slug, dir: c.dir, fixes: c.source?.issue })), validator: config.validator, node: process.execPath,
      user: config.git.user, email: config.git.email, dryRun: !publish,
    }),
  }));
}

// Function cards (K2): one per skill layer 4 described, refused ones included so a later run knows why. The graph
// files are written from them later (K3); here they go into the run report. A card off the schema is dropped.
const reviewerModel = backend.models().agents[config.agents.reviewer].model;
const cards = [];
for (const c of candidates) {
  const f = functions.get(c.slug);
  if (!f?.card) {
    if (!c.review.missing) c.notes.push(`card: ${f?.dropped.join(", ") ?? "reviewer gave no card"}`);
    continue;
  }
  const card = skillCard({ slug: c.slug, text: c.text, refused: c.status.startsWith("refused"), target: c.target,
    group: config.groups?.[c.target] ?? null, upstream: c.upstream, source: c.source, files: c.files.map((x) => x.name) }, f.card, reviewerModel);
  const errors = checkCard(card, vocab);
  if (errors.length) c.notes.push(`card dropped: ${errors.join(", ").slice(0, 160)}`);
  else cards.push(card);
  if (f.dropped.length) c.notes.push(`card: left out ${f.dropped.join(", ").slice(0, 160)}`);
}
// A skill layer 4 found to complement another: the pair is a merge candidate for sf_evolve, unless a layer refused it.
const merge = candidates.filter((c) => !c.status.startsWith("refused") && c.near?.relation === "complement" && c.near.known).map((c) => ({ skill: c.slug, with: c.near.with,
  where: c.neighbours.find((n) => n.name === c.near.with)?.where ?? c.similar.find((x) => x.name === c.near.with)?.where ?? null }));

// Outcomes for the sources: released and refused close a candidate, deferred and errors let it be selected again.
// A dry run decides nothing for good, so it only lists them in the report.
const outcomes = outcomeLines(candidates, { date, run: runTag });
if (publish && selectState) appendLines(selectState, outcomes.lines);
if (publish && option("--evals")) {
  const out = candidates.filter((c) => c.status === "released" && c.evals);
  const at = new Date().toISOString();
  appendLines(join(option("--evals"), EVAL_FILES.cases), out.map((c) => ({ repo: config.targets[c.target], slug: c.slug, date: at, model: c.evals.result.judge, cases: c.evals.cases })));
  appendLines(join(option("--evals"), EVAL_FILES.results), out.map((c) => ({ date: at, repo: config.targets[c.target], ...c.evals.result })));
}

// The raw review reply stays in the run report (not installed with any skill), so a refusal can be traced.
// Which models decided: the drafter's from draft-skills' report.json, the reviewer's and the sandbox's from this run.
const models = { draft: staged.models ?? null, factory: backend.models() };
const out = { runTag, date, publish, models, reviewReplies: reviewReplies.filter((r) => r !== undefined), cards, merge, candidates: candidates.map(({ text, files, ...c }) => ({ ...c, files: files.map((f) => f.name) })), releases,
  outcomes: { recorded: publish && Boolean(selectState), lines: outcomes.lines, skippedBadUpstream: outcomes.skipped } };
writeFileSync(join(stagedDir, `factory-report-${runTag}.json`), `${JSON.stringify(out, null, 2)}\n`);
for (const c of candidates) {
  console.log(`${c.status.padEnd(22)} ${c.slug} -> ${c.target ?? "-"}${c.notes.length ? `  (${c.notes.join("; ")})` : ""}`);
  if (!c.review.pass) console.log(`  reviewer: ${c.review.reasons.join(" | ")}`);
  for (const t of (c.sandbox?.calls ?? []).filter((x) => !x.ok)) console.log(`  sandbox refused: ${t.name} ${t.detail}`);
}
for (const r of releases) {
  const as = r.tag ?? (r.pushed ? "no tag (tag push failed)" : "no tag");
  console.log(`release ${r.repo}: ${r.added.length ? `${r.added.join(", ")} as ${as}` : "nothing new"}${r.pushed ? " (pushed)" : " (dry run, not pushed)"}`);
}
// Released but not tagged: the Macs install it only at the repo's next tag. Exit 3 (2 is a usage error) so the
// scheduled run reports it; running the same staged dir again would only refuse these skills as already in the repo.
const untagged = releases.filter((r) => r.pushed && !r.tag);
if (untagged.length) {
  console.error(`WARNING tag push failed for ${untagged.map((r) => `${r.repo} (${r.added.join(", ")})`).join("; ")}: released, not installed until the next release tag`);
  process.exitCode = 3;
}
if (selectState) {
  const tally = Object.entries(Object.groupBy(outcomes.lines, (l) => l.result)).map(([k, v]) => `${k} ${v.length}`).join(", ") || "none";
  console.log(`source outcomes: ${tally}${publish ? ` recorded in ${selectState}` : " (dry run, not recorded)"}`
    + `${outcomes.skipped.length ? `; not recorded, upstream or source fields malformed: ${outcomes.skipped.join(", ")}` : ""}`);
}
