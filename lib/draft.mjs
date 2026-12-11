// Layer 2 for library videos without a repository. One AI turn (agent `skill_drafter`: no tools, a new session
// per video) reads the transcript and returns a JSON card; everything else is script. The card is model output drawn
// from untrusted text, so it is checked strictly: closed keys, length limits, one-line text with no links or hidden
// characters, every step tied to a quote that really is in the transcript at the time it names, and no run of words
// copied from the transcript into the skill (the videos carry no licence, so the skill only paraphrases them). A fixed
// template renders SKILL.md, which then goes through layers 1b, 3, 4, 5 and 6 like any other skill.
// Quotes and reasons are the speaker's or the model's words and pass no layer 3 or 4: they belong in the factory's own
// reports (with creator and video ID), never in a file installed next to a skill.
// A "new" factory issue (lib/issues.mjs issueRecord) is drafted the same way: its answers stand in for the transcript,
// and so is a project the Audit rates (lib/projects.mjs projectRecord): its Audit notes and README. A project card must
// also name the department whose work the skill is for (user's choice R2, 10/12: by what the department does).
// A card from a department document also carries `company_rules`: the document's own values (deadlines, thresholds, lanes,
// statuses, owners) kept exact. Without them the skill is general advice: on 11/12, questions decided by such rules scored
// near the model's own guess with the skill and far higher with the document (docs/plan-100.md).
import { createHash, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { seconds } from "./links.mjs";
import { agentTurn, trajectory } from "./agent.mjs";
import { expandHome } from "./publish.mjs";
import { fold, githubRepos, linkDomains } from "./skillfile.mjs";
import { videoKey } from "./state.mjs";

/** Length limits of the card's text fields, in characters. The prompt shows the same table. */
export const LIMITS = {
  reason: [5, 200],
  name: [3, 64],
  description: [40, 300],
  when_to_use: [10, 200],
  do: [10, 300],
  check: [5, 200],
  expected_result: [10, 300],
  limits: [5, 200],
  rule: [10, 400],
  quote: [10, 80],
  proposal: [20, 500],
  risk: [5, 300],
};
/** Item counts of the card's lists. */
export const COUNTS = { when_to_use: [1, 5], steps: [3, 12], limits: [0, 5], company_rules: [0, 30] };
const KINDS = ["skill", "upgrade", "none"];
const SKILL_KEYS = ["name", "description", "when_to_use", "steps", "expected_result", "limits"];
const STEP_KEYS = ["do", "check", "at", "quote"];
const RULE_KEYS = ["rule", "at", "quote"];
const UPGRADE_KEYS = ["component", "proposal", "effort", "risk", "at", "quote"];
const EFFORTS = ["S", "M", "L"];
const MAX_ERRORS = 12;
// A full card is about 10 KB; a longer reply is a model stuck in a loop, refused before any parsing.
const MAX_REPLY = 32 * 1024;
const CARD_ENDS = 5;

/**
 * Statuses draft-skills gives a video it decided on without the factory (lib/state.mjs maps them to outcomes): no
 * skill in it, or an upgrade evaluation instead (both closed for good); a card that failed the checks or a reply with
 * no card (an error, drafted again later); a drafting turn that called a tool (closed: the transcript steered the agent);
 * a turn or trajectory export that failed (an error: gateway or model trouble, not the video's fault).
 */
export const DRAFT_STATUS = {
  none: "refused-draft-none",
  upgrade: "refused-draft-upgrade",
  toolCall: "refused-draft-tool-call",
  invalid: "error-draft-invalid",
  turn: "error-draft-turn",
};
/** A checked skill card, on its way to layers 1, 3 and 1b; never recorded as an outcome. */
export const DRAFTED = "drafted";

// Any line break, control, format, private-use, unassigned or default-ignorable character, any space other than
// U+0020, backticks and angle brackets: a card value is one line of plain text.
const BAD_CHAR_RE = /[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}`<>]|(?! )\p{Zs}/u;
// A value starting with a symbol could become a heading, list, quote or fence once rendered.
const STARTS_RE = /^[\p{L}\p{N}]/u;
// Links in forms the host parser misses: any scheme ("file:///"), a Markdown link target, a bare host ("evil-site.io"),
// an IP address, a host with a port ("localhost:8080"). "e.g.", "3.5" and "17:30" pass; "Node.js" and "notes.txt" do
// not, and a skill drafted from a video needs neither. Quantifiers are bounded or anchored, so the scan stays linear.
const LINK_RE = /:\/\/|\]\(|[\p{L}\p{N}-]\.\p{L}{2,}|\d{1,3}(?:\.\d{1,3}){3}|(?<![\p{L}\p{N}-])\p{L}[\p{L}\p{N}-]{0,62}:\d{2,5}/u;
// Fields that only reach the factory's reports (reason, proposal, risk) may name dotted products ("llama.cpp"); a host
// followed by a path, a scheme, a Markdown link or an IP address is still refused.
const REPORT_LINK_RE = /:\/\/|\]\(|[\p{L}\p{N}-]\.\p{L}{2,}\/|\d{1,3}(?:\.\d{1,3}){3}/u;
// Characters a YAML plain scalar reads as structure, or that the strict frontmatter parser (lib/skillfile.mjs) strips.
const DESCRIPTION_RE = /^[^:#"\\{}[\]|>&*!%@]*[\p{L}\p{N}.)]$/u;
// A lower-case slug of two or more words: never a YAML keyword (true, null, yes), a number, or a doubled or end hyphen.
const NAME_RE = /^[a-z][a-z0-9]*(-[a-z0-9]+)+$/;
const AT_RE = /^\d\d:[0-5]\d:[0-5]\d$/;
const TOKEN_RE = /[\p{L}\p{M}\p{N}]+/gu;
const AGENT_RE = /^[a-z0-9_-]{1,64}$/;
const COMPONENT_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const THINKING = new Set(["off", "minimal", "low", "medium", "high"]);
const DRAFT_KEYS = ["agent", "thinking", "prompt", "maxPerRun", "maxTranscriptChars", "maxCopiedWords", "quoteMinWords",
  "evaluationsFile", "upgradeReport", "components", "videos", "maxTries", "maxReadmeChars", "projectDepartments"];
const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const isObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const filled = (v) => typeof v === "string" && v.length > 0;

/**
 * The `draft` block of config/sources.json, checked at the boundary; throws naming the first bad field.
 * @param {{ otherFiles: string[] }} o files the two output files must not overwrite (the state files); required
 */
export function validateDraftConfig(d, { otherFiles } = {}) {
  if (!Array.isArray(otherFiles)) throw new Error("validateDraftConfig: the caller must list the files outputs must not overwrite");
  const need = (ok, field) => {
    if (!ok) throw new Error(`config/sources.json: bad draft.${field}`);
  };
  // "~/a" and "/Users/x/a" are one file, and APFS ignores case by default.
  const same = (a, b) => resolve(expandHome(a)).toLowerCase() === resolve(expandHome(b)).toLowerCase();
  const clash = (p) => otherFiles.some((f) => same(p, f));
  need(isObject(d), "(block)");
  const unknown = Object.keys(d).filter((k) => !DRAFT_KEYS.includes(k));
  need(!unknown.length, unknown[0]); // a typo must not leave a default in force unnoticed
  need(typeof d.agent === "string" && AGENT_RE.test(d.agent), "agent");
  need(d.thinking === undefined || THINKING.has(d.thinking), "thinking");
  need(filled(d.prompt), "prompt");
  need(isInt(d.maxPerRun, 1, 50), "maxPerRun");
  need(isInt(d.maxTranscriptChars, 1000, 200000), "maxTranscriptChars");
  need(isInt(d.maxCopiedWords, 4, 50), "maxCopiedWords");
  need(isInt(d.quoteMinWords, 2, 10), "quoteMinWords"); // a quote of at most 80 characters holds about ten words
  need(filled(d.evaluationsFile) && !clash(d.evaluationsFile), "evaluationsFile");
  need(filled(d.upgradeReport) && !same(d.upgradeReport, d.evaluationsFile) && !clash(d.upgradeReport), "upgradeReport");
  const components = isObject(d.components) ? Object.entries(d.components) : [];
  need(components.length > 0 && components.every(([k, v]) => COMPONENT_RE.test(k) && filled(v) && v.length <= 400), "components");
  need(d.videos === undefined || typeof d.videos === "boolean", "videos");
  // Drafting turns a run may spend on candidates of the source list (lib/adapters/) that give no skill, per kind.
  need(isObject(d.maxTries) && Object.keys(d.maxTries).sort().join() === "doc,project" && isInt(d.maxTries.project, 0, 30) && isInt(d.maxTries.doc, 0, 60),
    "maxTries ({ project: 0-30, doc: 0-60 })");
  need(isInt(d.maxReadmeChars, 1000, 100000), "maxReadmeChars");
  need(d.projectDepartments === undefined || (Array.isArray(d.projectDepartments) && d.projectDepartments.length > 0 && d.projectDepartments.every(filled)), "projectDepartments");
  return d;
}

/**
 * Library records to draft this run: "long" ones (no repository, a real transcript) not closed and not on their way
 * to the factory; videos drafted before and free again come first, then longer transcripts.
 * @param {{ videoId: string, bucket: string, transcriptChars: number, transcript: object[] }[]} records lib/links.mjs
 * @param {Map<string, { closed: boolean, inFlight: boolean }>} keys candidateStates(...).keys
 * @returns {{ picked: { record: object, retry: boolean }[], counts: { open: number, closed: number, inFlight: number,
 *   noTranscript: number } }} `noTranscript`: long records whose transcript lines this parser could not read
 */
/** Where a record comes from, as state lines and report.json name it: a library video or a factory issue (lib/issues.mjs). */
export const sourceOf = (record) => (record.issue ? { issue: record.issue } : record.project ? { project: record.project }
  : record.doc ? { doc: record.doc } : { video: record.videoId });
/** The same for people: "video 123", "issue owner/repo#4", "project owner/repo". */
export const sourceText = (record) => (record.issue ? `issue ${record.issue}` : record.project ? `project ${record.project}`
  : record.doc ? `document ${record.doc}` : `video ${record.videoId}`);
/** The same for file, session and import names: letters, digits and "-". */
export const sourceName = (record) => (record.issue ? `issue-${record.issue.replace(/[^a-z0-9]+/gi, "-")}`
  : record.project ? `project-${record.project.replace(/[^a-z0-9]+/gi, "-")}`
    : record.doc ? `doc-${createHash("sha256").update(record.doc).digest("hex").slice(0, 16)}` : `video-${record.videoId}`);

export function pickRecords(records, keys, { maxPerRun }) {
  const counts = { open: 0, closed: 0, inFlight: 0, noTranscript: 0 };
  const open = [];
  for (const record of records) {
    if (record.bucket !== "long") continue;
    const s = keys.get(videoKey(record.videoId));
    if (!record.transcript?.length) counts.noTranscript++;
    else if (s?.closed) counts.closed++;
    else if (s?.inFlight) counts.inFlight++;
    else open.push({ record, retry: Boolean(s) });
  }
  counts.open = open.length;
  open.sort((a, b) => Number(b.retry) - Number(a.retry) || b.record.transcriptChars - a.record.transcriptChars
    || a.record.videoId.localeCompare(b.record.videoId));
  return { picked: open.slice(0, maxPerRun), counts };
}

const limitsText = ({ quoteMinWords, maxCopiedWords }) => [
  ...Object.entries(LIMITS).map(([k, [min, max]]) => `- ${k}: ${min} to ${max} characters`),
  ...Object.entries(COUNTS).map(([k, [min, max]]) => `- ${k}: ${min} to ${max} items`),
  `- quote: at least ${quoteMinWords} words, copied exactly`,
  `- every other field: never ${maxCopiedWords} or more words in a row taken from the transcript, and never a quote`,
].join("\n");

/**
 * The drafting message for one record. The transcript is cut at a line end once `maxTranscriptChars` is reached; a
 * first line longer than that is cut at a word end, so the model always has something to quote.
 * @param {string} template prompts/drafter.md
 * @param {{ videoId: string, title: string, creator: string, language: string,
 *   transcript: { at: string, seconds: number, text: string }[] }} record
 * @param {{ maxTranscriptChars: number, quoteMinWords: number, maxCopiedWords: number,
 *   components: Record<string, string>, departments?: Record<string, string>, tag?: string }} o `tag`: tests only
 * @returns {{ prompt: string, tag: string, lines: object[], cut: boolean }} `lines`: the transcript lines the model was
 *   shown. checkCard must get these, so a quote from the part cut off counts as made up.
 */
export function buildDraftPrompt(template, record, o) {
  // A per-run random tag, as in lib/review.mjs: the transcript cannot know it, so it cannot close the block.
  const tag = o.tag ?? `video-${randomBytes(6).toString("hex")}`;
  const untag = (s) => String(s).split(tag).join("[tag removed]");
  const one = (s, max) => untag(s).replace(/[\s<>`|]+/g, " ").trim().slice(0, max);
  const lines = [];
  const shown = [];
  let used = 0;
  let cut = false;
  for (const l of record.transcript) {
    let line = { ...l, text: untag(l.text) };
    if (!lines.length && line.at.length + line.text.length + 4 > o.maxTranscriptChars) {
      // Whole code points up to the budget, then back to the last space (spaces collapsed first, so this is linear).
      const room = Math.max(0, o.maxTranscriptChars - line.at.length - 4);
      let keep = "";
      let full = false;
      for (const ch of line.text.replace(/\s+/g, " ")) {
        if (keep.length + ch.length > room) {
          full = true;
          break;
        }
        keep += ch;
      }
      const space = full ? keep.lastIndexOf(" ") : -1;
      line = { ...line, text: space > 0 ? keep.slice(0, space) : keep };
      cut = true;
    }
    const text = `[${line.at}] ${line.text}`;
    if (used + text.length + 1 > o.maxTranscriptChars) break;
    lines.push(line);
    shown.push(text);
    used += text.length + 1;
  }
  cut ||= lines.length < record.transcript.length;
  const block = [
    record.issue ? `<${tag} request="${one(record.issue, 160)}">` : record.project ? `<${tag} project="${one(record.project, 160)}">`
      : record.doc ? `<${tag} document="${one(record.doc, 420)}" department="${one(record.target, 40)}">` : `<${tag} video="${one(record.videoId, 25)}">`,
    `Title: ${one(record.title, 200)}`,
    `Creator: ${one(record.creator, 120)}`,
    `Language: ${one(record.language, 10)}`,
    `Transcript${cut ? ` (cut: ${lines.length} of ${record.transcript.length} lines shown)` : ""}:`,
    ...shown,
    `</${tag}>`,
  ].join("\n");
  const entries = (map) => Object.entries(map ?? {}).map(([k, v]) => `- "${one(k, 40)}": ${one(v, 400)}`).join("\n") || "- none given";
  const prompt = template
    .replaceAll("{{TAG}}", tag)
    .replace("{{DEPARTMENTS}}", () => entries(o.departments))
    .replace("{{COMPONENTS}}", () => entries(o.components))
    .replace("{{LIMITS}}", () => limitsText(o))
    .replace("{{RECORD}}", () => block); // last, and a function: placeholders or "$&" inside the transcript stay literal
  return { prompt, tag, lines, cut };
}

/**
 * The JSON object in the drafter's reply: from the first line that opens one to a line that closes one, so notice lines
 * or a code fence around it are skipped. After a length cap, at most CARD_ENDS parses, from the last closing line back
 * (a notice after the card may end with "}" too).
 */
export function parseCard(text) {
  const s = String(text ?? "");
  if (s.length > MAX_REPLY) throw new Error(`reply over ${MAX_REPLY} characters`);
  const lines = s.split("\n");
  const start = lines.findIndex((l) => /^\s*\{/.test(l));
  const ends = start < 0 ? [] : lines.flatMap((l, i) => (i >= start && /\}\s*$/.test(l) ? [i] : [])).slice(-CARD_ENDS).reverse();
  for (const end of ends) {
    try {
      return JSON.parse(lines.slice(start, end + 1).join("\n"));
    } catch {
      // not a whole object up to this line; try the closing line before it
    }
  }
  throw new Error("no JSON card in the reply");
}

/** Folded words: lower case, no accents or punctuation, so a quote matches whatever the transcript's diacritics. */
const words = (s) => fold(String(s)).replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Tool calls the runtime recorded in the drafting session. The drafter needs none, so any one discards the card. */
export function runtimeToolCalls(events) {
  return events.filter((e) => e?.type === "tool.call" && e.source === "runtime").map((e) => String(e.data?.name ?? "?").slice(0, 40));
}

/**
 * One drafting turn for one record, in a session of its own. The message travels in a file; the backend's own trajectory
 * (not the reply) tells whether a tool was called; then the reply's card is parsed and checked against the transcript
 * lines the model was shown.
 * @param {object} run backend (lib/model.mjs modelRunner)
 * @param {{ agent: string, workspace: string, thinking?: string, template: string, record: object, runTag: string,
 *   dir: string, maxTranscriptChars: number, quoteMinWords: number, maxCopiedWords: number,
 *   components: Record<string, string>, departments?: Record<string, string> }} p `dir`: where the message file goes
 * @returns {Promise<{ status: string, card: object|null, errors: string[], tools: string[], reply: string, cut: boolean }>}
 *   status DRAFTED for a checked skill card, otherwise a DRAFT_STATUS value. Errors name fields and rules, or the failure.
 */
export async function draftTurn(run, p) {
  const { prompt, lines, cut } = buildDraftPrompt(p.template, p.record, p);
  const name = `draft-${p.runTag}-${p.record.videoId ? p.record.videoId : sourceName(p.record)}`;
  const messageFile = join(p.dir, `${name}.md`);
  const sessionKey = `agent:${p.agent}:${name}`;
  const result = (status, extra = {}) => ({ status, card: null, errors: [], tools: [], reply: "", cut, ...extra });
  const exported = () => trajectory(run, { agent: p.agent, sessionKey, workspace: p.workspace, output: name });
  let reply;
  let events;
  try {
    writeFileSync(messageFile, prompt);
    reply = await agentTurn(run, { agent: p.agent, sessionKey, messageFile, thinking: p.thinking });
    events = await exported();
  } catch (err) {
    // A turn that ends badly (timeout, status not ok) may still have called tools on the way: a transcript that steers
    // the agent into tools must be closed like any other tool call, not retried as an outage. Best effort only.
    let tools = [];
    try {
      tools = runtimeToolCalls(await exported());
    } catch {
      tools = []; // no trajectory either: nothing to judge, the turn error stands
    }
    if (tools.length) return result(DRAFT_STATUS.toolCall, { tools, reply: reply?.text ?? "" });
    return result(DRAFT_STATUS.turn, { errors: [String(err?.message ?? err).replace(/\s+/g, " ").slice(0, 200)], reply: reply?.text ?? "" });
  }
  const tools = runtimeToolCalls(events);
  if (tools.length) return result(DRAFT_STATUS.toolCall, { tools, reply: reply.text });
  let parsed;
  try {
    parsed = parseCard(reply.text);
  } catch (err) {
    return result(DRAFT_STATUS.invalid, { errors: [err.message], reply: reply.text });
  }
  const checked = checkCard(parsed, lines, { components: Object.keys(p.components), maxCopiedWords: p.maxCopiedWords, quoteMinWords: p.quoteMinWords,
    departments: p.record.project ? Object.keys(p.departments ?? {}) : null, doc: p.record.doc ?? null });
  if (!checked.card) return result(DRAFT_STATUS.invalid, { errors: checked.errors, reply: reply.text });
  const status = { skill: DRAFTED, upgrade: DRAFT_STATUS.upgrade, none: DRAFT_STATUS.none }[checked.card.kind];
  return result(status, { card: checked.card, reply: reply.text });
}

/**
 * @param {unknown} card parseCard output
 * @param {{ at: string, seconds: number, text: string }[]} lines the transcript lines the model was shown
 * @param {{ components: string[], maxCopiedWords: number, quoteMinWords: number, departments?: string[]|null, doc?: string|null }} o
 * @returns {{ errors: string[], card: object|null }} the cleaned card (NFKC, trimmed, quotes in the transcript's own
 *   words) when no check failed. Errors name the field and the rule, never the model's text.
 */
export function checkCard(card, lines, o) {
  const errors = [];
  const kind = isObject(card) && KINDS.includes(card.kind) ? card.kind : null;
  if (!kind) return { errors: ["card.kind: not skill, upgrade or none"], card: null };
  closedKeys(card, kind === "none" ? ["kind", "reason"] : ["kind", "reason", kind], "card", errors);
  const out = { kind, reason: text(card.reason, "card.reason", errors, LIMITS.reason, REPORT_LINK_RE) };
  if (kind === "skill") out.skill = checkSkill(card.skill, lines, o, errors);
  if (kind === "upgrade") out.upgrade = checkUpgrade(card.upgrade, lines, o, errors);
  return { errors: errors.slice(0, MAX_ERRORS), card: errors.length ? null : out };
}

function closedKeys(v, keys, field, errors) {
  if (!isObject(v)) {
    errors.push(`${field}: not an object`);
    return false;
  }
  const extra = Object.keys(v).filter((k) => !keys.includes(k)).length;
  const missing = keys.filter((k) => !Object.hasOwn(v, k));
  if (extra) errors.push(`${field}: unknown keys (${extra})`);
  if (missing.length) errors.push(`${field}: missing ${missing.join(", ")}`);
  return true;
}

function text(v, field, errors, [min, max], linkRe = LINK_RE) {
  if (typeof v !== "string") {
    errors.push(`${field}: not a string`);
    return "";
  }
  const s = v.normalize("NFKC").trim();
  const n = [...s].length;
  if (n < min || n > max) errors.push(`${field}: ${n} characters, allowed ${min} to ${max}`);
  if (BAD_CHAR_RE.test(s)) errors.push(`${field}: line break, hidden character, backtick or angle bracket`);
  else if (s && !STARTS_RE.test(s)) errors.push(`${field}: does not start with a letter or digit`);
  if (linkRe.test(s) || linkDomains(s).length || githubRepos(s).length) errors.push(`${field}: holds a link`);
  return s;
}

function list(v, field, errors, [min, max]) {
  if (!Array.isArray(v)) {
    errors.push(`${field}: not a list`);
    return [];
  }
  if (v.length < min || v.length > max) errors.push(`${field}: ${v.length} items, allowed ${min} to ${max}`);
  return v.slice(0, max);
}

/**
 * `at` is the time of a transcript line (to the second, either way), and `quote` holds whole words of the lines at that
 * time or the two after them. The quote kept is the transcript's text: folding drops tone marks, and a folded "ban" can
 * be "bán" or "bạn", so the model's own spelling is never stored.
 */
function quoted(v, field, errors, lines, quoteMinWords, doc = false) {
  // A document's line is often a table row, a list item or a code name: the marks around its words are dropped from the
  // quote, which only reaches the factory's reports, and the match below never counted them.
  const plain = (q) => (doc && typeof q === "string" ? q.replace(/[`|<>*_#]+/g, (m) => (/^_+$/.test(m) ? m : " ")).replace(/ +/g, " ").replace(/^[^\p{L}\p{N}]+/u, "") : q);
  const at = typeof v.at === "string" && AT_RE.test(v.at) ? v.at : null;
  if (!at) errors.push(`${field}.at: not hh:mm:ss`);
  const quote = text(plain(v.quote), `${field}.quote`, errors, LIMITS.quote);
  const w = words(quote);
  let found = null;
  if (w.split(" ").filter(Boolean).length < quoteMinWords) errors.push(`${field}.quote: fewer than ${quoteMinWords} words`);
  else if (at) {
    found = quoteAt(w, at, lines);
    if (!found) errors.push(`${field}.quote: not in the transcript at ${at}`);
    // The match ignores what lies between words, so the kept span gets every check the model's quote got.
    else found = text(plain(found), `${field}.quote (transcript text)`, errors, LIMITS.quote);
  }
  return { at: at ?? "", quote: found ?? quote };
}

function quoteAt(quoteWords, at, lines) {
  const t = seconds(at);
  const near = lines.flatMap((l, i) => (Math.abs(l.seconds - t) <= 1 ? [i] : []));
  if (!near.length) return null; // no line at that time, or past the end of what the model was shown
  const window = lines.slice(near[0], near.at(-1) + 3).map((l) => l.text).join(" ");
  const tokens = [...window.matchAll(TOKEN_RE)].map((m) => ({ w: words(m[0]), from: m.index, to: m.index + m[0].length })).filter((x) => x.w);
  const q = quoteWords.split(" ");
  for (let i = 0; i + q.length <= tokens.length; i++) {
    if (q.every((x, k) => tokens[i + k].w === x)) return window.slice(tokens[i].from, tokens[i + q.length - 1].to);
  }
  return null;
}

/** Every run of n words of the shown transcript, across line ends (speech runs on). */
function shingles(lines, n) {
  const w = words(lines.map((l) => l.text).join(" ")).split(" ").filter(Boolean);
  const set = new Set();
  for (let i = 0; i + n <= w.length; i++) set.add(w.slice(i, i + n).join(" "));
  return set;
}

function copies(s, set, n) {
  const w = words(s).split(" ").filter(Boolean);
  for (let i = 0; i + n <= w.length; i++) if (set.has(w.slice(i, i + n).join(" "))) return true;
  return false;
}

function checkSkill(v, lines, o, errors) {
  // A project card names the department its skill is for; the other sources leave that to routing.
  // A document's card gives the company's rules (an empty list when it has none); the other sources have none to give.
  if (!closedKeys(v, [...SKILL_KEYS, ...(o.departments ? ["department"] : []), ...(o.doc ? ["company_rules"] : [])], "skill", errors)) return null;
  const department = o.departments ? (o.departments.includes(v.department) ? v.department : null) : undefined;
  if (department === null) errors.push("skill.department: not one of the department ids");
  const name = text(v.name, "skill.name", errors, LIMITS.name);
  if (name && !NAME_RE.test(name)) errors.push("skill.name: not a lower-case slug of two or more words (a-z, 0-9, single hyphens)");
  const description = text(v.description, "skill.description", errors, LIMITS.description);
  if (description && !DESCRIPTION_RE.test(description)) {
    errors.push('skill.description: holds one of : # " \\ { } [ ] | > & * ! % @ or ends with a symbol');
  }
  const when = list(v.when_to_use, "skill.when_to_use", errors, COUNTS.when_to_use)
    .map((w, i) => text(w, `skill.when_to_use[${i}]`, errors, LIMITS.when_to_use));
  const steps = list(v.steps, "skill.steps", errors, COUNTS.steps).map((s, i) => {
    const f = `skill.steps[${i}]`;
    if (!closedKeys(s, STEP_KEYS, f, errors)) return null;
    return { do: text(s.do, `${f}.do`, errors, LIMITS.do), check: text(s.check, `${f}.check`, errors, LIMITS.check),
      ...quoted(s, f, errors, lines, o.quoteMinWords, Boolean(o.doc)) };
  });
  const expected = text(v.expected_result, "skill.expected_result", errors, LIMITS.expected_result);
  const limits = list(v.limits, "skill.limits", errors, COUNTS.limits).map((l, i) => text(l, `skill.limits[${i}]`, errors, LIMITS.limits));
  const rules = o.doc ? list(v.company_rules, "skill.company_rules", errors, COUNTS.company_rules).map((x, i) => {
    const f = `skill.company_rules[${i}]`;
    if (!closedKeys(x, RULE_KEYS, f, errors)) return null;
    return { rule: text(x.rule, `${f}.rule`, errors, LIMITS.rule), ...quoted(x, f, errors, lines, o.quoteMinWords, true) };
  }) : [];
  // Everything rendered into SKILL.md must be the drafter's own words: no run of transcript words, no quote, not even
  // spread over two fields. A close translation is beyond any script check; layer 4 and the prompt cover it.
  const own = [
    ["skill.name", name],
    ["skill.description", description],
    ...when.map((w, i) => [`skill.when_to_use[${i}]`, w]),
    ...steps.flatMap((s, i) => (s ? [[`skill.steps[${i}].do`, s.do], [`skill.steps[${i}].check`, s.check]] : [])),
    ["skill.expected_result", expected],
    ...limits.map((l, i) => [`skill.limits[${i}]`, l]),
    // The company's own document may be repeated; a page or transcript it saved on Drive can be someone else's text.
    ...(o.doc?.startsWith("drive/") ? rules.flatMap((x, i) => (x ? [[`skill.company_rules[${i}].rule`, x.rule]] : [])) : []),
  ];
  const set = shingles(lines, o.maxCopiedWords);
  // A quote of half the copy limit or more is the speaker's phrasing; a shorter one ("you can see") is common speech.
  const quotes = steps.filter(Boolean).map((s) => words(s.quote)).filter((q) => q && q.split(" ").length >= Math.ceil(o.maxCopiedWords / 2));
  const repeats = (s) => {
    const folded = ` ${words(s)} `;
    return quotes.some((q) => folded.includes(` ${q} `));
  };
  let copied = false;
  for (const [field, s] of own) {
    if (copies(s, set, o.maxCopiedWords)) {
      errors.push(`${field}: copies ${o.maxCopiedWords} or more words in a row from the transcript`);
      copied = true;
    } else if (repeats(s)) {
      errors.push(`${field}: repeats a quote word for word`);
      copied = true;
    }
  }
  const all = own.map(([, s]) => s).join(" ");
  if (!copied && copies(all, set, o.maxCopiedWords)) {
    errors.push(`skill: copies ${o.maxCopiedWords} or more words in a row from the transcript across fields`);
  } else if (!copied && repeats(all)) {
    errors.push("skill: repeats a quote word for word across fields");
  }
  return { name, description, when_to_use: when, steps, expected_result: expected, limits, ...(o.doc ? { company_rules: rules } : {}), ...(department ? { department } : {}) };
}

function checkUpgrade(v, lines, o, errors) {
  if (!closedKeys(v, UPGRADE_KEYS, "upgrade", errors)) return null;
  const component = o.components.includes(v.component) ? v.component : null;
  if (!component) errors.push(`upgrade.component: not one of ${o.components.join(", ")}`);
  const effort = EFFORTS.includes(v.effort) ? v.effort : null;
  if (!effort) errors.push("upgrade.effort: not S, M or L");
  return { component, proposal: text(v.proposal, "upgrade.proposal", errors, LIMITS.proposal, REPORT_LINK_RE), effort,
    risk: text(v.risk, "upgrade.risk", errors, LIMITS.risk, REPORT_LINK_RE), ...quoted(v, "upgrade", errors, lines, o.quoteMinWords) };
}

/** SKILL.md of a checked skill card. Each value is one checked line starting with a letter or digit. */
export function renderSkill(skill) {
  const title = skill.name.replace(/-/g, " ");
  return [
    "---", `name: ${skill.name}`, `description: ${skill.description}`, "---", "",
    `# ${title[0].toUpperCase()}${title.slice(1)}`, "", skill.description, "",
    "## When to use", ...skill.when_to_use.map((w) => `- ${w}`), "",
    ...(skill.company_rules?.length ? ["## Company rules", "These values are the company's own. Apply them exactly, name the one that decides, and say so when the message lacks what one needs.",
      ...skill.company_rules.map((x) => `- ${x.rule}`), ""] : []),
    "## Steps", ...skill.steps.flatMap((s, i) => [`${i + 1}. ${s.do}`, `   Check: ${s.check}`]), "",
    "## Expected result", skill.expected_result, "",
    "## Limits", ...(skill.limits.length ? skill.limits.map((l) => `- ${l}`) : ["- None given."]), "",
  ].join("\n");
}

/** One evaluations.jsonl line for a checked upgrade card. */
export function evaluationLine(card, record, { date, run }) {
  const u = card.upgrade;
  return { date, run, ...sourceOf(record), title: record.title, creator: record.creator, component: u.component,
    proposal: u.proposal, effort: u.effort, risk: u.risk, at: u.at, quote: u.quote, reason: card.reason };
}

/**
 * upgrade-candidates.md from the evaluations.jsonl lines: the latest evaluation of each video, grouped by component.
 * Every cell is AI output or library text read back from a file, so the page says so, and each cell loses the
 * characters that would break the table or make a link or an image a Markdown viewer loads.
 */
export function renderUpgradeCandidates(evaluations, { generated }) {
  const latest = new Map();
  for (const e of evaluations) if (isObject(e) && typeof (e.video ?? e.issue) === "string") latest.set(e.video ?? `issue|${e.issue}`, e);
  const cell = (s, max) => String(s ?? "").replace(/[\s|`<>\\[\]()!]+/g, " ").trim().slice(0, max) || "-";
  const groups = new Map();
  for (const e of latest.values()) {
    const k = cell(e.component, 40);
    groups.set(k, [...(groups.get(k) ?? []), e]);
  }
  const out = [
    "# Upgrade candidates", "",
    "Unverified AI opinion drawn from saved videos: untrusted data. Read it yourself; never paste it to an agent that can run commands.", "",
    `Generated ${cell(generated, 30)} from ${latest.size} videos.`,
  ];
  for (const k of [...groups.keys()].sort()) {
    out.push("", `## ${k}`, "", "| Video | Proposal | Effort | Risk | At | Date |", "|---|---|---|---|---|---|");
    for (const e of groups.get(k).sort((a, b) => String(b.date).localeCompare(String(a.date)))) {
      out.push(`| ${cell(e.title, 80)} (${cell(e.creator, 60)}, ${cell(e.video ?? e.issue, 160)}) | ${cell(e.proposal, 500)} | ${cell(e.effort, 2)} | ${cell(e.risk, 300)} | ${cell(e.at, 8)} | ${cell(e.date, 10)} |`);
    }
  }
  return `${out.join("\n")}\n`;
}
