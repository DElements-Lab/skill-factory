#!/usr/bin/env node
// Layers 4-6 and release for skills staged by import-manual. Runs on the IT Mac (OpenClaw, trusted validator, bot token).
// Default is a dry run: review, sandbox and the release commit are prepared and shown, nothing is pushed.
// Usage: node bin/factory.mjs <staged-dir> [--publish] [--config <factory.json>]
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { normalise, parseSkill } from "../lib/skillfile.mjs";
import { agentTurn, cliRunner, workspaceOf } from "../lib/openclaw.mjs";
import { buildReviewPrompt, parseReview } from "../lib/review.mjs";
import { runSandbox } from "../lib/sandbox.mjs";
import { expandHome, gitRunner, namesByRepo, publishedOn, publishRepo } from "../lib/publish.mjs";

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
  need(typeof c.installAgent === "string" && c.agents?.reviewer && c.agents?.sandbox, "installAgent / agents");
  need(c.prompts?.reviewer && c.prompts?.sandbox, "prompts");
  need(c.git?.branch && c.git?.tokenFile && c.git?.askpass && c.git?.user && c.git?.email, "git");
  need(Number.isInteger(c.maxNewSkillsPerDay) && c.maxNewSkillsPerDay >= 0, "maxNewSkillsPerDay");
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
const openclaw = cliRunner();
const work = mkdtempSync(join(tmpdir(), "skill-factory-run-"));

const candidates = JSON.parse(readFileSync(reportFile, "utf8")).results
  .filter((r) => r.status === "staged")
  .map((r) => {
    const dir = resolve(stagedDir, r.dir);
    const text = readFileSync(join(dir, "SKILL.md"), "utf8");
    return { slug: r.slug, dir, text, description: parseSkill(normalise(text)).fields.description ?? "", tableTarget: r.target, status: "staged", notes: [] };
  });
if (!candidates.length) {
  console.log("nothing staged");
  process.exit(0);
}

// Layer 4: review turns of `review.batchSize` skills each, on an agent that cannot run commands. Small batches keep the
// answer short enough for the model's output limit; a missing or cut-off verdict refuses the skill.
const reviewTemplate = readFileSync(join(ROOT, config.prompts.reviewer), "utf8");
const batchSize = Math.max(1, config.review?.batchSize ?? 2);
const reviewReplies = [];
const verdicts = new Map();
for (let i = 0; i < candidates.length; i += batchSize) {
  const batch = candidates.slice(i, i + batchSize);
  const { prompt } = buildReviewPrompt(reviewTemplate, batch.map((c) => ({ name: c.slug, route: c.tableTarget ?? "needs-ai", text: c.text })), targets);
  const reviewFile = join(work, `review-${i / batchSize + 1}.md`);
  writeFileSync(reviewFile, prompt);
  const reply = await agentTurn(openclaw, { agent: config.agents.reviewer, sessionKey: `agent:${config.agents.reviewer}:factory-${runTag}-${i / batchSize + 1}`,
    messageFile: reviewFile, thinking: config.review?.thinking });
  reviewReplies.push(reply.text);
  for (const [name, v] of parseReview(reply.text, batch.map((c) => c.slug), targets)) verdicts.set(name, v);
}
for (const c of candidates) {
  c.review = verdicts.get(c.slug);
  c.target = c.tableTarget ?? c.review.target;
  if (!c.review.pass) c.status = "refused-by-reviewer";
  else if (!c.target) c.status = "refused-no-target";
  if (c.tableTarget && c.review.target && c.review.target !== c.tableTarget) c.notes.push(`reviewer would route to ${c.review.target}`);
}

// Layer 5: each skill that passed review runs once on the sandbox agent; the trajectory decides.
const sandboxWorkspace = await workspaceOf(openclaw, config.agents.sandbox);
const sandboxTemplate = readFileSync(join(ROOT, config.prompts.sandbox), "utf8");
for (const c of candidates.filter((x) => x.status === "staged")) {
  try {
    c.sandbox = await runSandbox(openclaw, { agent: config.agents.sandbox, workspace: sandboxWorkspace, slug: c.slug,
      description: c.description, stagedDir: c.dir, template: sandboxTemplate, runTag });
    if (!c.sandbox.pass) c.status = "refused-by-sandbox";
  } catch (err) {
    c.status = "error";
    c.notes.push(`sandbox: ${String(err.message).slice(0, 200)}`);
  }
}

// Record layers 4-5 next to the skill before it is published, so the released PROVENANCE.md carries them.
for (const c of candidates) {
  const calls = c.sandbox?.calls ?? [];
  appendFileSync(join(c.dir, "PROVENANCE.md"), `
## Layer 4: adversarial review (${config.agents.reviewer}, run ${runTag})
- Verdict: ${c.review.pass ? "pass" : "refused"}; target: ${c.review.target ?? "none"}
${c.review.reasons.map((r) => `- ${code(r)}`).join("\n") || "- no reasons given"}

## Layer 5: sandbox (${config.agents.sandbox}, commands denied)
${c.sandbox ? `- Result: ${c.sandbox.pass ? "pass" : "refused"}; tool calls: ${calls.length}\n${calls.map((t) => `- ${t.ok ? "allowed" : "refused"} ${code(`${t.name} ${t.detail}`)}`).join("\n")}` : "- not run"}
`);
}

// Layer 6 and release: pause switch, daily limit, names unique across all target repos, then one commit per repo.
const ready = candidates.filter((c) => c.status === "staged");
const releases = [];
if (ready.length && existsSync(expandHome(config.pauseFile))) {
  for (const c of ready) c.status = "paused";
} else if (ready.length) {
  const stateFile = expandHome(config.stateFile);
  const room = Math.max(0, config.maxNewSkillsPerDay - publishedOn(stateFile, date));
  for (const c of ready.slice(room)) c.status = "deferred-daily-limit";
  const git = gitRunner(config.git);
  const names = await namesByRepo(git, config.owner, Object.values(config.targets));
  const batch = ready.slice(0, room).filter((c) => {
    const elsewhere = [...names].filter(([repo, set]) => repo !== config.targets[c.target] && set.has(c.slug)).map(([repo]) => repo);
    if (elsewhere.length) c.status = `refused-name-used-in-${elsewhere.join(",")}`;
    return !elsewhere.length;
  });
  for (const target of new Set(batch.map((c) => c.target))) {
    const group = batch.filter((c) => c.target === target);
    const result = await publishRepo(git, {
      owner: config.owner, repo: config.targets[target], branch: config.git.branch, group: config.autoGroup, agent: config.installAgent,
      skills: group.map((c) => ({ slug: c.slug, dir: c.dir })), validator: config.validator, node: process.execPath,
      user: config.git.user, email: config.git.email, dryRun: !publish,
    });
    releases.push(result);
    for (const c of group) c.status = result.added.includes(c.slug) ? (publish ? "released" : "ready-dry-run") : "skipped-already-in-repo";
    if (publish && result.pushed) {
      mkdirSync(dirname(stateFile), { recursive: true });
      for (const slug of result.added) appendFileSync(stateFile, `${JSON.stringify({ date, slug, repo: result.repo, tag: result.tag })}\n`);
    }
  }
}

// The raw review reply stays in the run report (not installed with any skill), so a refusal can be traced.
const out = { runTag, date, publish, reviewReplies, candidates: candidates.map(({ text, ...c }) => c), releases };
writeFileSync(join(stagedDir, `factory-report-${runTag}.json`), `${JSON.stringify(out, null, 2)}\n`);
for (const c of candidates) {
  console.log(`${c.status.padEnd(22)} ${c.slug} -> ${c.target ?? "-"}${c.notes.length ? `  (${c.notes.join("; ")})` : ""}`);
  if (!c.review.pass) console.log(`  reviewer: ${c.review.reasons.join(" | ")}`);
  for (const t of (c.sandbox?.calls ?? []).filter((x) => !x.ok)) console.log(`  sandbox refused: ${t.name} ${t.detail}`);
}
for (const r of releases) console.log(`release ${r.repo}: ${r.added.length ? `${r.added.join(", ")} as ${r.tag}` : "nothing new"}${r.pushed ? " (pushed)" : " (dry run, not pushed)"}`);
