// Loop A's request intake (SKILL-FACTORY §3.2.3): issues filed with the forms in infra/issue-forms/ on the department
// repositories. An issue is read only when it is open, carries the intake label and was written by someone with a role
// on the repository; adding the label is the approval at the door. Issue text is outside data, like a transcript: it
// only reaches the drafter's prompt as data and goes through every check a video candidate goes through.
import { fold, SLUG_RE } from "./skillfile.mjs";
import { issueKey } from "./state.mjs";
import { parseSlug } from "./upstream.mjs";

/** GitHub's author_association values. */
export const ASSOCIATIONS = ["OWNER", "MEMBER", "COLLABORATOR", "CONTRIBUTOR", "FIRST_TIME_CONTRIBUTOR", "FIRST_TIMER", "MANNEQUIN", "NONE"];

/**
 * Field labels of the two forms, as GitHub writes them into the body ("### <label>"). The forms in infra/issue-forms/
 * must use these labels; test/issues.test.mjs checks they do.
 */
export const FORM_FIELDS = {
  kind: "Loại",
  slug: "Skill cần sửa",
  task: "Việc cần làm",
  io: "Đầu vào và đầu ra",
  example: "Ví dụ",
  platform: "Nền tảng và nhóm",
  urgency: "Mức gấp",
};
/** Answers of the kind dropdown: one option per form. A tool request (T1) is listed for sf_tool_ci, never drafted here. */
export const KINDS = { new: "Skill mới", change: "Sửa skill có sẵn", tool: "Tool mới" };
const REQUIRED = ["kind", "task", "io"];
const NO_RESPONSE = "_No response_";
const PAGE = 100;
const MAX_PAGES = 10;

/** Sections of an issue form body: "### Label" then the answer up to the next heading; "_No response_" is empty. */
export function formSections(body) {
  const sections = new Map();
  let label = null;
  let lines = [];
  const flush = () => {
    if (label === null) return;
    const text = lines.join("\n").trim();
    sections.set(fold(label), text === NO_RESPONSE ? "" : text);
  };
  for (const line of String(body ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    const heading = /^###\s+(.+?)\s*$/.exec(line);
    if (heading) {
      flush();
      [label, lines] = [heading[1], []];
    } else if (label !== null) lines.push(line);
  }
  flush();
  return sections;
}

/**
 * The request in an issue body, or the reason it is not one.
 * @returns {{ request: { kind: "new"|"change", slug: string|null, task: string, io: string, example: string,
 *   platform: string, urgency: string } } | { reason: string }}
 */
export function parseRequest(body, { maxBodyChars }) {
  if (String(body ?? "").length > maxBodyChars) return { reason: `body over ${maxBodyChars} characters` };
  const sections = formSections(body);
  const field = (k) => sections.get(fold(FORM_FIELDS[k])) ?? null;
  const missing = REQUIRED.filter((k) => !field(k));
  if (missing.length) return { reason: `not a factory form: no ${missing.map((k) => `"${FORM_FIELDS[k]}"`).join(", ")}` };
  const kind = Object.keys(KINDS).find((k) => fold(KINDS[k]) === fold(field("kind")));
  if (!kind) return { reason: `kind "${field("kind").slice(0, 40)}" is not one of ${Object.values(KINDS).map((k) => `"${k}"`).join(", ")}` };
  const slug = field("slug") ? field("slug").replace(/`/g, "").trim().toLowerCase() : null;
  if (kind === "change" && !slug) return { reason: `a change request names no skill ("${FORM_FIELDS.slug}")` };
  if (slug && !SLUG_RE.test(slug)) return { reason: `"${slug.slice(0, 40)}" is not a skill name` };
  const text = (k) => field(k) ?? "";
  return { request: { kind, slug: kind === "change" ? slug : null, task: text("task"), io: text("io"), example: text("example"),
    platform: text("platform"), urgency: text("urgency") } };
}

/** The `intake` block of config/sources.json: undefined means no intake. Throws "sources: intake...". */
export function checkIntake(intake) {
  if (intake === undefined) return;
  const need = (cond, what) => {
    if (!cond) throw new Error(`sources: intake.${what}`);
  };
  need(intake && typeof intake === "object", "must be an object");
  need(Array.isArray(intake.repos) && intake.repos.length && intake.repos.every((r) => typeof r === "string" && /^[\w.-]+$/.test(r)),
    "repos: repository names under the owner of config/factory.json");
  need(typeof intake.label === "string" && intake.label.trim(), "label");
  need(Number.isInteger(intake.maxPerRun) && intake.maxPerRun >= 0, "maxPerRun: a count");
  need(Array.isArray(intake.associations) && intake.associations.length && intake.associations.every((a) => ASSOCIATIONS.includes(a)),
    `associations: some of ${ASSOCIATIONS.join(", ")}`);
  need(Number.isInteger(intake.maxBodyChars) && intake.maxBodyChars > 0, "maxBodyChars: a positive count");
}

/** Open issues of one repository with the label, oldest first; pull requests are left out by the caller. */
async function openIssues(gh, slug, label) {
  const { owner, repo } = parseSlug(slug);
  const all = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const batch = await gh.api(`/repos/${owner}/${repo}/issues?state=open&labels=${encodeURIComponent(label)}`
      + `&sort=created&direction=asc&per_page=${PAGE}&page=${page}`);
    if (batch === null) throw new Error("repository not found or not readable with this token");
    if (!Array.isArray(batch)) throw new Error("GitHub answered something other than a list");
    all.push(...batch);
    if (batch.length < PAGE) return { issues: all, truncated: false };
  }
  return { issues: all, truncated: true };
}

/**
 * The "new" requests to draft this run, the "change" and "tool" requests, and why every other labelled issue was left. New
 * ones: retries first (an issue whose earlier attempt ended in an error), then oldest first; at most `maxPerRun`. Change
 * requests are for sf_evolve (SKILL-FACTORY §3.4), tool requests for sf_tool_ci (§3.5): listed, oldest first, never
 * drafted here and never capped.
 * @param {{ api: (path: string) => Promise<any> }} gh lib/upstream.mjs githubClient
 * @param {Map<string, { closed: boolean, inFlight: boolean }>} keys lib/state.mjs candidateStates(...).keys
 * @returns {Promise<{ picked: object[], improve: object[], tools: object[], skipped: { issue: string, reason: string }[],
 *   errors: { repo: string, error: string }[], counts: { open: number, closed: number, inFlight: number, overCap: number } }>}
 */
export async function pickIssues(gh, intake, { owner, keys }) {
  const open = [];
  const improve = [];
  const tools = [];
  const skipped = [];
  const errors = [];
  const counts = { open: 0, closed: 0, inFlight: 0, overCap: 0 };
  const allowed = new Set(intake.associations);
  for (const name of intake.repos) {
    const slug = `${owner}/${name}`;
    let listed;
    try {
      listed = await openIssues(gh, slug, intake.label);
    } catch (err) {
      errors.push({ repo: slug, error: String(err?.message ?? err).slice(0, 300) });
      continue;
    }
    if (listed.truncated) errors.push({ repo: slug, error: `more than ${PAGE * MAX_PAGES} open "${intake.label}" issues, the newest not read` });
    for (const i of listed.issues) {
      if (!Number.isInteger(i?.number) || i.number < 1) continue;
      const issue = `${slug}#${i.number}`.toLowerCase();
      if (i.pull_request) continue; // the issues list carries pull requests too
      const skip = (reason) => skipped.push({ issue, reason });
      if (i.state !== "open") skip(`state ${String(i.state).slice(0, 20)}`);
      else if (!allowed.has(i.author_association)) skip(`author ${String(i.user?.login ?? "?").slice(0, 40)} is ${String(i.author_association).slice(0, 30)}, not ${[...allowed].join("/")}`);
      else {
        const s = keys.get(issueKey(issue));
        if (s?.closed) counts.closed++;
        else if (s?.inFlight) counts.inFlight++;
        else {
          const parsed = parseRequest(i.body, intake);
          if (parsed.reason) skip(parsed.reason);
          else ({ change: improve, tool: tools }[parsed.request.kind] ?? open).push({ issue, repo: slug, number: i.number, title: String(i.title ?? "").slice(0, 200), url: i.html_url ?? null,
            author: i.user?.login ?? null, createdAt: i.created_at ?? null, retry: Boolean(s), ...parsed.request });
        }
      }
    }
  }
  counts.open = open.length;
  const older = (a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) || a.issue.localeCompare(b.issue);
  open.sort((a, b) => Number(b.retry) - Number(a.retry) || older(a, b));
  improve.sort(older);
  tools.sort(older);
  const picked = open.slice(0, intake.maxPerRun);
  counts.overCap = open.length - picked.length;
  for (const x of open.slice(intake.maxPerRun)) skipped.push({ issue: x.issue, reason: `over the run cap (${intake.maxPerRun})` });
  return { picked, improve, tools, skipped, errors, counts };
}

const hhmmss = (n) => [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60].map((v) => String(v).padStart(2, "0")).join(":");

/**
 * A "new" request as a drafter record (lib/draft.mjs): its answers, one line each, stand in for a transcript, numbered
 * 00:00:01, 00:00:02... so a step's "at" and "quote" point at the line of the request they come from.
 */
export function issueRecord(x) {
  const transcript = [];
  for (const k of ["task", "io", "example", "platform", "urgency"]) {
    for (const text of String(x[k] ?? "").split("\n").map((l) => l.trim()).filter(Boolean)) {
      const seconds = transcript.length + 1;
      transcript.push({ at: hhmmss(seconds), seconds, text: `${FORM_FIELDS[k]}: ${text}` });
    }
  }
  return { videoId: null, issue: x.issue, title: x.title, creator: x.author ?? "", language: "unknown", transcript,
    transcriptChars: transcript.reduce((n, l) => n + l.text.length, 0) };
}
