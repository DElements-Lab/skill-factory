// sf_evo, the company's Evo, first version (docs/signals.md; user's choices ha26-ha29 of 11/12): rules only, no model. It
// reads the counts of the last days (lib/signals.mjs readDays) and the company catalog (catalog.jsonl of the state
// branch), and says what is missing, what is used, which Mac went quiet. Reports go to issues of this repo: one standing
// report, rewritten in place, and one issue per new gap. An issue is recognised by its label and by the marker on the
// first line of its body, open or closed: a gap someone closed is answered and never filed again.
import { isoWeek } from "./evolve.mjs";
import { FORM_FIELDS, KINDS } from "./issues.mjs";
import { addDays, vnDate } from "./signals.mjs";

const PAGE = 100;
const MAX_PAGES = 10;
const LISTED = 20; // rows of one table in the report
export const REPORT_MARKER = "<!-- sf_evo:report -->";
export const gapMarker = (g) => `<!-- sf_evo:gap:${g.kind}:${g.name} -->`;
const KIND_VI = { command: "lệnh", module: "module Python" };

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const plain = (s) => String(s ?? "").toLowerCase().replace(/_/g, "-").replace(/^auto-/, "");

/** The finished days sf_evo looks at: windowDays of them, ending yesterday in Vietnam. */
export function evoWindow(config, now) {
  const to = addDays(vnDate(now), -1);
  return { from: addDays(to, 1 - config.evo.windowDays), to };
}

/** name -> { name, machines: Set, days: Set, sessions } over one map (skills, commands, modules) of the records. */
function tally(records, field) {
  const out = new Map();
  for (const r of records) {
    for (const [name, n] of Object.entries(r[field])) {
      if (!n) continue;
      if (!out.has(name)) out.set(name, { name, machines: new Set(), days: new Set(), sessions: 0 });
      const t = out.get(name);
      t.machines.add(r.machine);
      t.days.add(r.day);
      t.sessions += n;
    }
  }
  return out;
}
const flat = (t) => ({ name: t.name, machines: [...t.machines].sort(byText), days: t.days.size, sessions: t.sessions });
const strongest = (a, b) => b.machines.length - a.machines.length || b.days - a.days || b.sessions - a.sessions || byText(a.name, b.name);

/** Names a catalog row answers to: its slug, its name and its own folder (the name the Macs see in the path). */
const namesOf = (row) => [row.slug, row.name, String(row.path ?? "").split("/").at(-2)].filter(Boolean).map(plain);

/**
 * The report, by rule:
 * - gaps: commands and modules missing on gapMachines Macs or on gapDays days, without those a catalogued tool or skill
 *   carries the name of ("auto-" dropped). A skill that only mentions the name does not provide it: it is listed as related;
 * - skills: used but not in the catalog; and how many released skills of the Macs' departments were never used;
 * - silent: Macs without a file for the last silentDays finished days or more;
 * - unread: the share of events the Macs could not read, so the other numbers are too low by about that much.
 */
export function buildEvoReport({ records, invalid = [], rows, config, now }) {
  const e = config.evo;
  const { from, to } = evoWindow(config, now);
  const live = rows.filter((r) => r.status === "released" || r.status === "legacy");
  const known = new Set(live.flatMap(namesOf));
  const gaps = [];
  for (const [kind, field] of [["command", "commands"], ["module", "modules"]]) {
    for (const t of tally(records, field).values()) {
      if (t.machines.size < e.gapMachines && t.days.size < e.gapDays) continue;
      if (known.has(plain(t.name))) continue;
      const word = new RegExp(`(^|[^a-z0-9])${plain(t.name).replace(/[.+]/g, "\\$&")}($|[^a-z0-9])`);
      const related = live.filter((r) => word.test(plain(`${r.slug} ${r.description ?? ""}`))).map((r) => r.slug);
      gaps.push({ kind, ...flat(t), related: [...new Set(related)].sort(byText).slice(0, 3) });
    }
  }
  const used = tally(records, "skills");
  const usedNames = new Set([...used.keys()].map(plain));
  const departments = [...config.machines, "common", "manager"];
  const neverUsed = {};
  for (const r of rows) {
    if (r.status !== "released" || !departments.includes(r.department)) continue;
    const n = (neverUsed[r.department] ??= { released: 0, neverUsed: 0 });
    n.released++;
    if (!namesOf(r).some((x) => usedNames.has(x))) n.neverUsed++;
  }
  const machines = config.machines.map((machine) => {
    const mine = records.filter((r) => r.machine === machine);
    const last = mine.map((r) => r.day).sort(byText).at(-1) ?? null;
    const quiet = last ? (Date.parse(to) - Date.parse(last)) / 86_400_000 : e.windowDays;
    const sum = (k) => mine.reduce((s, r) => s + r.summary[k], 0);
    const [events, unread] = [sum("events"), sum("events_unread")];
    return { machine, days: mine.length, last, quietDays: quiet, silent: quiet >= e.silentDays, sessions: sum("sessions"), events, unread,
      unreadShare: events ? Math.round(Math.min(1, unread / events) * 1000) / 1000 : null,
      unlisted: sum("unlisted_commands") + sum("unlisted_modules") };
  });
  const [events, unread] = [machines.reduce((s, m) => s + m.events, 0), machines.reduce((s, m) => s + m.unread, 0)];
  return { v: 1, date: vnDate(now), week: isoWeek(new Date(now).toISOString().slice(0, 10)), window: { from, to }, files: records.length, invalid,
    gaps: gaps.sort(strongest),
    skills: { used: used.size, notInCatalog: [...used.values()].filter((t) => !known.has(plain(t.name))).map(flat).sort(strongest), neverUsed },
    machines, silent: machines.filter((m) => m.silent).map((m) => m.machine),
    unreadShare: events ? Math.round(Math.min(1, unread / events) * 1000) / 1000 : null };
}

const pct = (x) => (x === null ? "-" : `${Math.round(x * 1000) / 10}%`);
const more = (list) => (list.length > LISTED ? [``, `và ${list.length - LISTED} tên nữa.`] : []);

/** The report as markdown (Vietnamese: the owner and IT read it). `issues`: gap marker -> issue number, when known. */
export function renderEvoReport(r, { issues = new Map(), waiting = 0 } = {}) {
  const lines = [`Evo công ty, tuần ${r.week}, cập nhật ${r.date}. Số liệu ${r.window.from} đến ${r.window.to}, ${r.files} tệp ngày. Chỉ có số đếm và tên; không gọi model.`,
    ``, `## Lệnh và module còn thiếu (${r.gaps.length})`, ``];
  if (!r.gaps.length) lines.push(`Không có.`);
  else {
    lines.push(`| tên | loại | máy | số ngày | số phiên | skill có nhắc tới | issue |`, `|---|---|---|---:|---:|---|---|`,
      ...r.gaps.slice(0, LISTED).map((g) => `| \`${g.name}\` | ${KIND_VI[g.kind]} | ${g.machines.join(", ")} | ${g.days} | ${g.sessions} | ${g.related.join(", ") || "-"} | ${issues.has(gapMarker(g)) ? `#${issues.get(gapMarker(g))}` : "-"} |`),
      ...more(r.gaps));
    if (waiting) lines.push(``, `${waiting} mục chưa mở issue vì đã đủ trần của tuần.`);
  }
  lines.push(``, `## Skill đang dùng mà chưa có trong catalog (${r.skills.notInCatalog.length} trên ${r.skills.used})`, ``);
  if (!r.skills.notInCatalog.length) lines.push(`Không có.`);
  else lines.push(`| skill | máy | số ngày | số phiên |`, `|---|---|---:|---:|`,
    ...r.skills.notInCatalog.slice(0, LISTED).map((s) => `| \`${s.name}\` | ${s.machines.join(", ")} | ${s.days} | ${s.sessions} |`), ...more(r.skills.notInCatalog));
  lines.push(``, `## Skill trong catalog không được dùng lần nào`, ``, `| phòng | đã phát hành | không dùng |`, `|---|---:|---:|`,
    ...Object.entries(r.skills.neverUsed).map(([d, n]) => `| ${d} | ${n.released} | ${n.neverUsed} |`));
  lines.push(``, `## Máy`, ``, `| máy | ngày có số | ngày cuối | phiên | sự kiện không đọc được | lệnh, module ngoài danh sách |`, `|---|---:|---|---:|---:|---:|`,
    ...r.machines.map((m) => `| ${m.machine}${m.silent ? " (mất tín hiệu)" : ""} | ${m.days} | ${m.last ?? "-"} | ${m.sessions} | ${pct(m.unreadShare)} | ${m.unlisted} |`),
    ``, `Tổng phần không đọc được: ${pct(r.unreadShare)}. Số ở trên thấp hơn thực tế chừng đó.`);
  if (r.invalid.length) lines.push(``, `Tệp bị loại vì không qua kiểm: ${r.invalid.map((x) => `\`${x.file}\``).join(", ")}.`);
  return `${lines.join("\n")}\n`;
}

/** A gap as a tool request: the fields of infra/issue-forms/tool-new.yml, the marker first (text before a heading is no answer). */
export function gapIssue(g, r) {
  const what = `${KIND_VI[g.kind]} \`${g.name}\``;
  const field = (k, text) => [`### ${FORM_FIELDS[k]}`, ``, text, ``];
  return { title: `[tool mới] Thiếu ${KIND_VI[g.kind]} ${g.name} trên ${g.machines.join(", ")}`,
    body: [gapMarker(g), ``, ...field("kind", KINDS.tool),
      ...field("task", `Agent gọi ${what} nhưng máy không có: ${g.sessions} phiên, ${g.days} ngày, máy ${g.machines.join(", ")} (${r.window.from} đến ${r.window.to}). `
        + `IT chọn một: cài lên máy, làm tool thay thế, hoặc sửa skill để không gọi nữa.${g.related.length ? ` Skill có nhắc tới tên này: ${g.related.join(", ")}.` : ""}`),
      ...field("io", "Chưa rõ: Evo chỉ có số đếm, không có nội dung phiên. Người nhận việc điền trước khi gắn nhãn factory."),
      ...field("platform", g.machines.join(", ")), ...field("urgency", "Thường"),
      `Đóng issue này thì Evo không mở lại cho cùng tên.`].join("\n") };
}

/** GitHub issues of one repository. The token goes only into the header and never into a message. */
export function issuesClient({ owner, repo, token, fetch: f = fetch, api = "https://api.github.com" }) {
  return async (method, path, body) => {
    const res = await f(`${api}/repos/${owner}/${repo}${path}`, { method, redirect: "error", signal: AbortSignal.timeout(30_000),
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "skill-factory-evo",
        ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (res.status === 404 && method === "GET") return null;
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`GitHub ${method} ${path.split("?")[0]}: HTTP ${res.status} ${String(json?.message ?? "").slice(0, 200)}`);
    return json;
  };
}

/** Every issue with the label, open and closed, oldest first. A list cut short would file issues twice: it throws. */
async function labelled(gh, label) {
  const all = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const batch = await gh("GET", `/issues?state=all&labels=${label}&sort=created&direction=asc&per_page=${PAGE}&page=${page}`);
    if (!Array.isArray(batch)) throw new Error(`issues with label ${label}: not a list`);
    all.push(...batch.filter((i) => !i.pull_request));
    if (batch.length < PAGE) return all;
  }
  throw new Error(`more than ${PAGE * MAX_PAGES} issues with label ${label}`);
}
const markerOf = (issue) => String(issue.body ?? "").split(/\r?\n/, 1)[0].trim();

/**
 * Mode write: at most maxNewIssuesPerWeek new gap issues an ISO week (counted on GitHub, so no state of its own), then
 * the standing report created once and rewritten in place.
 * @returns {Promise<{ created: { name: string, number: number }[], known: number, waiting: number, report: number, action: string }>}
 */
export async function syncIssues(gh, r, config) {
  const e = config.evo;
  for (const [name, description] of [[e.reportLabel, "Evo công ty: báo cáo tuần"], [e.gapLabel, "Evo công ty: lệnh hoặc module còn thiếu"]]) {
    if (await gh("GET", `/labels/${name}`) !== null) continue;
    await gh("POST", "/labels", { name, color: "5319e7", description }).catch((err) => {
      if (!/ HTTP 422 /.test(err.message)) throw err; // a run next to this one made it first; a label really missing stops create()
    });
  }
  const create = async (issue, label) => {
    const made = await gh("POST", "/issues", { ...issue, labels: [label] });
    if (!Number.isInteger(made?.number)) throw new Error("new issue: no number in the reply");
    // Without its label the next run would not find it and would file it again.
    if (!(made.labels ?? []).some((l) => l.name === label)) throw new Error(`issue #${made.number} was made without the label ${label}: add it by hand`);
    return made.number;
  };

  // The lowest issue of every name, open or closed. A higher one still open comes from two runs at the same time and is
  // closed here: at the start of every run too, so a close that failed once is done the next day.
  const firstPerName = async () => {
    const first = new Map();
    for (const i of (await labelled(gh, e.gapLabel)).sort((a, b) => a.number - b.number)) {
      if (!markerOf(i).startsWith("<!-- sf_evo:gap:")) continue;
      if (!first.has(markerOf(i))) first.set(markerOf(i), i);
      else if (i.state === "open") await gh("PATCH", `/issues/${i.number}`, { state: "closed", state_reason: "not_planned" });
    }
    return first;
  };
  const filed = await firstPerName();
  const issues = new Map([...filed].map(([marker, i]) => [marker, i.number]));
  const thisWeek = [...filed.values()].filter((i) => isoWeek(String(i.created_at).slice(0, 10)) === r.week).length;
  const fresh = r.gaps.filter((g) => !issues.has(gapMarker(g)));
  const created = [];
  for (const g of fresh.slice(0, Math.max(0, e.maxNewIssuesPerWeek - thisWeek))) {
    const number = await create(gapIssue(g, r), e.gapLabel);
    issues.set(gapMarker(g), number);
    created.push({ name: g.name, number });
  }
  // A run by hand next to the daily one may have filed the same names in between. Both look again and both keep the
  // lowest number, so one issue stays whoever was first.
  if (created.length) for (const [marker, i] of await firstPerName()) issues.set(marker, i.number);
  const waiting = fresh.length - created.length;

  const title = `Evo: báo cáo tuần ${r.week}`;
  const body = `${REPORT_MARKER}\n\n${renderEvoReport(r, { issues, waiting })}`;
  const standing = (await labelled(gh, e.reportLabel)).find((i) => markerOf(i) === REPORT_MARKER);
  if (!standing) {
    const mine = await create({ title, body }, e.reportLabel);
    const keep = Math.min(mine, ...(await labelled(gh, e.reportLabel)).filter((i) => markerOf(i) === REPORT_MARKER).map((i) => i.number));
    if (keep < mine) await gh("PATCH", `/issues/${mine}`, { state: "closed", state_reason: "not_planned" });
    return { created, known: r.gaps.length - fresh.length, waiting, report: keep, action: "created" };
  }
  const same = standing.title === title && standing.body === body && standing.state === "open";
  if (!same) await gh("PATCH", `/issues/${standing.number}`, { title, body, state: "open" });
  return { created, known: r.gaps.length - fresh.length, waiting, report: standing.number, action: same ? "unchanged" : "updated" };
}
