import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkIntake, FORM_FIELDS, issueRecord, KINDS, parseRequest, pickIssues } from "../lib/issues.mjs";
import { loadSources } from "../lib/sources.mjs";
import { candidateStates, isFileKey, issueKey, outcomeLines } from "../lib/state.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const intake = loadSources(join(ROOT, "config/sources.json")).intake;

/** An issue body as GitHub writes it from a form: "### <label>", a blank line, the answer. */
const body = (fields) => Object.entries(fields).map(([k, v]) => `### ${FORM_FIELDS[k]}\n\n${v ?? "_No response_"}`).join("\n\n");
const newBody = body({ kind: KINDS.new, task: "Viết caption TikTok từ mô tả sản phẩm", io: "Vào: mô tả. Ra: 3 caption", example: null, platform: "TikTok", urgency: "Thường" });
const changeBody = (slug) => body({ kind: KINDS.change, slug, task: "Caption quá dài", io: "Ra: dưới 150 ký tự", example: null, platform: null, urgency: "Gấp" });

/** A GitHub API stand-in: path prefix -> list of issues (one page), or an Error to throw. */
function fakeGitHub(repos) {
  const calls = [];
  return {
    calls,
    api: async (path) => {
      calls.push(path);
      const hit = Object.entries(repos).find(([slug]) => path.startsWith(`/repos/${slug}/issues?`));
      if (!hit) return null;
      if (hit[1] instanceof Error) throw hit[1];
      return /[?&]page=1(&|$)/.test(path) ? hit[1] : [];
    },
  };
}
const issue = (number, associationOrFields = "COLLABORATOR", text = newBody) => ({
  number, state: "open", title: `request ${number}`, body: text, html_url: `https://github.com/x/y/issues/${number}`,
  user: { login: `user${number}` }, author_association: associationOrFields, created_at: `2026-12-0${number % 9 + 1}T00:00:00Z`,
});

test("an issue form body is read by its labels; empty answers and missing fields are told apart", () => {
  assert.deepEqual(parseRequest(newBody, intake).request, {
    kind: "new", slug: null, task: "Viết caption TikTok từ mô tả sản phẩm", io: "Vào: mô tả. Ra: 3 caption", example: "",
    platform: "TikTok", urgency: "Thường" });
  assert.equal(parseRequest(changeBody("`Tiktok-Caption`"), intake).request.slug, "tiktok-caption");
  assert.match(parseRequest(changeBody(null), intake).reason, /names no skill/);
  assert.match(parseRequest(changeBody("../etc"), intake).reason, /not a skill name/);
  assert.match(parseRequest("please make me a skill", intake).reason, /^not a factory form: no "Loại", "Việc cần làm", "Đầu vào và đầu ra"$/);
  assert.match(parseRequest(newBody.replace(KINDS.new, "Khác"), intake).reason, /is not one of "Skill mới", "Sửa skill có sẵn", "Tool mới"/);
  assert.match(parseRequest(newBody + "x".repeat(intake.maxBodyChars), intake).reason, /^body over \d+ characters$/);
  // Windows line ends and a label written in another case still read.
  assert.equal(parseRequest(newBody.replace(/\n/g, "\r\n").replace("### Việc cần làm", "### VIỆC CẦN LÀM"), intake).request.kind, "new");
});

test("the forms in infra/issue-forms use the labels and kinds the parser reads", () => {
  const fields = Object.values(FORM_FIELDS);
  for (const [file, kind, optional] of [["skill-new.yml", KINDS.new, ["slug"]], ["skill-change.yml", KINDS.change, []], ["tool-new.yml", KINDS.tool, ["slug"]]]) {
    const yml = readFileSync(join(ROOT, "infra/issue-forms", file), "utf8").replace(/\r\n/g, "\n");
    const labels = [...yml.matchAll(/^\s+label:\s*(.+?)\s*$/gm)].map((m) => m[1]);
    assert.deepEqual(labels, fields.filter((l) => !optional.some((k) => FORM_FIELDS[k] === l)), file);
    assert.match(yml, new RegExp(`label: ${FORM_FIELDS.kind}\\n\\s+options:\\n\\s+- ${kind}\\n\\s+default: 0`), file);
  }
});

test("S-15: of two labelled issues, the collaborator's becomes a candidate and the outsider's is skipped with its reason", async () => {
  const gh = fakeGitHub({ "DElements-Lab/dept-mkt-ecom": [issue(1, "COLLABORATOR"), issue(2, "NONE")], "DElements-Lab/dept-mkt-social": [] });
  const r = await pickIssues(gh, intake, { owner: "DElements-Lab", keys: new Map() });
  assert.deepEqual(r.picked.map((x) => [x.issue, x.kind, x.repo]), [["delements-lab/dept-mkt-ecom#1", "new", "DElements-Lab/dept-mkt-ecom"]]);
  assert.deepEqual(r.skipped, [{ issue: "delements-lab/dept-mkt-ecom#2", reason: "author user2 is NONE, not OWNER/MEMBER/COLLABORATOR" }]);
  assert.deepEqual(r.errors, []);
  assert.match(gh.calls[0], /^\/repos\/DElements-Lab\/dept-mkt-ecom\/issues\?state=open&labels=factory&/);
});

test("issues in state, pull requests, change requests, a cap and an unreadable repository", async () => {
  const pr = { ...issue(9), pull_request: { url: "x" } };
  const gh = fakeGitHub({
    "o/a": [issue(1), issue(2), issue(3), issue(4), issue(5, "MEMBER", changeBody("tiktok-caption")), issue(6, "OWNER", "free text"), issue(7), pr,
      issue(8, "MEMBER", newBody.replace(KINDS.new, KINDS.tool))],
    "o/b": new Error("GitHub /repos/o/b/issues: HTTP 403"),
  });
  const keys = new Map([[issueKey("o/a#1"), { closed: true }], [issueKey("o/a#2"), { inFlight: true }], [issueKey("o/a#4"), { closed: false, inFlight: false }]]);
  const r = await pickIssues(gh, { ...intake, repos: ["a", "b", "c"], maxPerRun: 2 }, { owner: "o", keys });
  // #4 errored before: first. Then the older of #3 and #7. The change request #5 and the tool request #8 are not drafted,
  // capped or counted: they are listed for sf_evolve and sf_tool_ci.
  assert.deepEqual(r.picked.map((x) => [x.issue, x.retry, x.kind, x.slug]), [["o/a#4", true, "new", null], ["o/a#3", false, "new", null]]);
  assert.deepEqual(r.improve.map((x) => [x.issue, x.kind, x.slug, x.author]), [["o/a#5", "change", "tiktok-caption", "user5"]]);
  assert.deepEqual(r.tools.map((x) => [x.issue, x.kind, x.slug, x.task]), [["o/a#8", "tool", null, "Viết caption TikTok từ mô tả sản phẩm"]]);
  assert.deepEqual(r.counts, { open: 3, closed: 1, inFlight: 1, overCap: 1 });
  assert.deepEqual(r.skipped.map((s) => s.issue), ["o/a#6", "o/a#7"]);
  assert.match(r.skipped[0].reason, /^not a factory form/);
  assert.equal(r.skipped[1].reason, "over the run cap (2)");
  assert.deepEqual(r.errors, [{ repo: "o/b", error: "GitHub /repos/o/b/issues: HTTP 403" },
    { repo: "o/c", error: "repository not found or not readable with this token" }]);
});

test("a new request becomes a drafter record: its answers are the numbered transcript lines", () => {
  const record = issueRecord({ issue: "o/a#3", title: "request 3", author: "user3", ...parseRequest(newBody, intake).request });
  assert.deepEqual(record.transcript.map((l) => [l.at, l.seconds, l.text]), [
    ["00:00:01", 1, "Việc cần làm: Viết caption TikTok từ mô tả sản phẩm"], ["00:00:02", 2, "Đầu vào và đầu ra: Vào: mô tả. Ra: 3 caption"],
    ["00:00:03", 3, "Nền tảng và nhóm: TikTok"], ["00:00:04", 4, "Mức gấp: Thường"]]);
  assert.deepEqual([record.videoId, record.issue, record.title, record.creator, record.transcriptChars],
    [null, "o/a#3", "request 3", "user3", record.transcript.reduce((n, l) => n + l.text.length, 0)]);
});

test("intake settings are checked", () => {
  checkIntake(undefined);
  checkIntake(intake);
  for (const [k, v, what] of [["repos", [], /repos/], ["repos", ["o/r"], /repos/], ["label", " ", /label/], ["maxPerRun", -1, /maxPerRun/],
    ["associations", ["ADMIN"], /associations/], ["maxBodyChars", 0, /maxBodyChars/]]) {
    assert.throws(() => checkIntake({ ...intake, [k]: v }), what, k);
  }
});

test("an issue drafted and decided is one state key, apart from upstream files", () => {
  const { lines, skipped } = outcomeLines([
    { slug: "tiktok-caption", status: "released", target: "tiktok", source: { issue: "o/a#4" } },
    { slug: "bad", status: "released", source: { issue: "o/a#0" } },
  ], { date: "2026-12-09", run: "20261209000000" });
  assert.deepEqual(skipped, ["bad"]);
  assert.equal(lines[0].issue, "o/a#4");
  const { keys } = candidateStates([{ kind: "candidate", status: "selected", date: "2026-12-09", run: "r", issue: "o/a#4", name: "tiktok-caption" }, ...lines],
    { maxErrors: 3, inFlightDays: 2, errorCooldownDays: 14, today: "2026-12-09" });
  assert.equal(keys.get(issueKey("O/A#4")).closed, true);
  assert.equal(isFileKey(issueKey("o/a#4")), false);
  assert.equal(isFileKey("o/a|skills/x/SKILL.md|" + "0".repeat(40)), true);
});
