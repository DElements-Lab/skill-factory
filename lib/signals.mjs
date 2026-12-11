// The counts the department Macs send (sf_signals, docs/signals.md): decoded and checked here as if the sender were
// hostile. Only counts, skill names and names of public commands and modules may enter (ha28, ha33): one thing out of
// place refuses the whole payload. An error names the path and the rule, never the value: the value may be the very text
// that must not be in a log. The same check runs on the files of the branch before sf_evo reads them.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const DAY_MS = 86_400_000;
const VN_OFFSET_MS = 7 * 3_600_000; // the Macs count local days, Asia/Ho_Chi_Minh, no summer time
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
// A skill name as signals.py takes it from a path: no capitals, dots or other signs, so no e-mail, file or person name with them.
const SKILL_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_SENT_AGE_DAYS = 2; // an old run started again in Harness must not put old counts over new ones
const MAX_COUNT = 10_000_000;
export const SUMMARY_KEYS = ["sessions", "events", "events_unread", "tool_calls", "tool_results", "tool_errors", "unlisted_commands", "unlisted_modules"];
const DAY_KEYS = ["day", "machine", "summary", "skills", "commands", "modules"];

export class SignalError extends Error {}
const refuse = (path, rule) => {
  throw new SignalError(`${path}: ${rule}`);
};

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** config/signals.json, checked at the edge. Throws "config/signals.json: <what>". */
export function loadSignalsConfig(raw) {
  const c = typeof raw === "string" ? JSON.parse(raw) : raw;
  const need = (ok, what) => {
    if (!ok) throw new Error(`config/signals.json: ${what}`);
  };
  const int = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
  const names = (v) => Array.isArray(v) && v.length > 0 && v.every((n) => typeof n === "string" && NAME_RE.test(n));
  need(isObj(c), "an object");
  need(typeof c.branch === "string" && /^[a-z]+(\/[a-z]+)*$/.test(c.branch) && !["main", "state"].includes(c.branch), "branch: a branch of its own");
  need(Array.isArray(c.machines) && c.machines.length > 0 && c.machines.every((m) => /^[a-z]{1,24}$/.test(m)), "machines");
  need(int(c.maxJsonBytes, 1000, 90_000), "maxJsonBytes: 1000-90000"); // base64 of it must fit one environment variable (128 KiB on Linux)
  need(int(c.maxAgeDays, 1, 60), "maxAgeDays: 1-60");
  need(int(c.maxRunsPerDay, 1, 48), "maxRunsPerDay: 1-48");
  need(int(c.keepDays, c.maxAgeDays + 1, 730), "keepDays: more than maxAgeDays");
  const e = c.evo;
  need(isObj(e) && int(e.windowDays, 3, 60) && int(e.gapMachines, 1, 20) && int(e.gapDays, 1, 60) && int(e.silentDays, 1, 30)
    && int(e.maxNewIssuesPerWeek, 0, 20), "evo: windowDays, gapMachines, gapDays, silentDays, maxNewIssuesPerWeek");
  need([e.reportLabel, e.gapLabel].every((l) => typeof l === "string" && /^[a-z-]{1,40}$/.test(l)) && e.reportLabel !== e.gapLabel, "evo: two labels");
  need(names(c.publicCommands) && names(c.publicModules), "publicCommands, publicModules: names");
  return c;
}

/** The date in Vietnam at `now` (ms), "YYYY-MM-DD". */
export const vnDate = (now) => new Date(now + VN_OFFSET_MS).toISOString().slice(0, 10);
/** `date` moved by `n` days. */
export const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

function checkDate(v, path) {
  if (typeof v !== "string" || !DAY_RE.test(v)) refuse(path, "not a YYYY-MM-DD date");
  const ms = Date.parse(`${v}T00:00:00Z`);
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== v) refuse(path, "no such date");
  return v;
}

function checkKeys(o, keys, path) {
  if (!isObj(o)) refuse(path, "not an object");
  if (Object.keys(o).some((k) => !keys.includes(k))) refuse(path, "unknown key");
  for (const k of keys) if (!Object.hasOwn(o, k)) refuse(path, `no ${k}`);
}

function checkCount(v, path) {
  if (!Number.isInteger(v) || Object.is(v, -0) || v < 0 || v > MAX_COUNT) refuse(path, `not a whole number 0-${MAX_COUNT}`);
  return v;
}

/** A map name -> count, its names sorted. `allowed`: the public list the names must be on, or null (skill names, SKILL_RE). */
function checkNames(o, path, allowed) {
  if (!isObj(o)) refuse(path, "not an object");
  const out = [];
  Object.keys(o).forEach((name, i) => {
    const at = `${path}[${i}]`;
    if (!(allowed ? NAME_RE : SKILL_RE).test(name)) refuse(at, "not a plain name");
    if (/\d{5,}/.test(name)) refuse(at, "a run of 5 or more digits in a name");
    // A phone number split by dots or dashes has no such run; 9 digits are the shortest one written in full.
    if (name.replace(/\D/g, "").length >= 9) refuse(at, "9 or more digits in a name");
    if (allowed && !allowed.has(name)) refuse(at, "not on the public list of config/signals.json");
    out.push([name, checkCount(o[name], at)]);
  });
  return Object.fromEntries(out.sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** One { day, machine, summary, skills, commands, modules }, rebuilt from checked values only. */
export function checkDay(d, path, config) {
  checkKeys(d, DAY_KEYS, path);
  const day = checkDate(d.day, `${path}.day`);
  if (typeof d.machine !== "string" || !config.machines.includes(d.machine)) refuse(`${path}.machine`, "not a known machine");
  checkKeys(d.summary, SUMMARY_KEYS, `${path}.summary`);
  const summary = Object.fromEntries(SUMMARY_KEYS.map((k) => [k, checkCount(d.summary[k], `${path}.summary.${k}`)]));
  return { day, machine: d.machine, summary, skills: checkNames(d.skills, `${path}.skills`, null),
    commands: checkNames(d.commands, `${path}.commands`, new Set(config.publicCommands)),
    modules: checkNames(d.modules, `${path}.modules`, new Set(config.publicModules)) };
}

/**
 * The payload variable of sf_signals: base64url of one compact JSON string. Throws SignalError on the first thing wrong.
 * @param {string} encoded
 * @param {ReturnType<typeof loadSignalsConfig>} config
 * @param {number} now ms
 */
export function decodePayload(encoded, config, now) {
  const max = config.maxJsonBytes;
  if (typeof encoded !== "string" || !encoded) refuse("payload", "empty");
  if (encoded.length > Math.ceil(max / 3) * 4) refuse("payload", `over ${max} bytes`);
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(encoded)) refuse("payload", "not base64url");
  const bytes = Buffer.from(encoded, "base64url");
  if (bytes.toString("base64url") !== encoded.replace(/=+$/, "")) refuse("payload", "not base64url");
  if (bytes.length > max) refuse("payload", `over ${max} bytes`);
  let text;
  let p;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    p = JSON.parse(text);
  } catch {
    refuse("payload", "not JSON in UTF-8"); // the parser's message quotes the input
  }
  // JSON.parse keeps the last of two equal keys and drops the first unseen: written back, such a text gets shorter.
  // An exponent gets longer and could make up for it, so none is taken, with spaces before it or not.
  if (/:\s*-?\d+[.eE]/.test(text) || JSON.stringify(p).length !== text.length) refuse("payload", "not compact JSON, or a key given twice");
  checkKeys(p, ["v", "sent", "days"], "payload");
  if (p.v !== 1) refuse("v", "not 1");
  const today = vnDate(now);
  if (checkDate(p.sent, "sent") > today) refuse("sent", "in the future");
  if (p.sent < addDays(today, -MAX_SENT_AGE_DAYS)) refuse("sent", `older than ${MAX_SENT_AGE_DAYS} days`);
  if (!Array.isArray(p.days) || !p.days.length) refuse("days", "not a list with entries");
  if (p.days.length > config.machines.length * (config.maxAgeDays + 1)) refuse("days", "too many entries");
  const seen = new Set();
  const oldest = addDays(today, -config.maxAgeDays);
  const days = p.days.map((d, i) => {
    const path = `days[${i}]`;
    const x = checkDay(d, path, config);
    if (x.day > today) refuse(`${path}.day`, "in the future");
    if (x.day < oldest) refuse(`${path}.day`, `older than ${config.maxAgeDays} days`);
    if (seen.has(`${x.day}|${x.machine}`)) refuse(path, "the same machine and day twice");
    seen.add(`${x.day}|${x.machine}`);
    return x;
  });
  return { sent: p.sent, days };
}

const fileOf = (dir, d) => join(dir, "signals", d.day, `${d.machine}.json`);

/**
 * Write signals/<day>/<machine>.json into a checkout, replacing an earlier file of the same day and machine, then remove
 * day folders past keepDays. Nothing is touched when every file is already there as is.
 * @returns {{ changed: string[], pruned: string[] }} "<day>/<machine>" written, days removed
 */
export function writeDays(dir, days, config, now) {
  const changed = [];
  for (const d of days) {
    const file = fileOf(dir, d);
    const text = `${JSON.stringify({ v: 1, ...d }, null, 1)}\n`;
    if (existsSync(file) && readFileSync(file, "utf8") === text) continue;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    changed.push(`${d.day}/${d.machine}`);
  }
  const pruned = [];
  const root = join(dir, "signals");
  if (changed.length) {
    const oldest = addDays(vnDate(now), -config.keepDays);
    for (const day of readdirSync(root).filter((n) => DAY_RE.test(n) && n < oldest)) {
      rmSync(join(root, day), { recursive: true });
      pruned.push(day);
    }
  }
  return { changed, pruned };
}

/**
 * The stored days `from`..`to`, each file checked again: the branch is data too. A file that does not pass is named by
 * its place and left out.
 * @returns {{ records: object[], invalid: { file: string, why: string }[] }}
 */
export function readDays(dir, config, { from, to }) {
  const records = [];
  const invalid = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    for (const machine of config.machines) {
      const file = fileOf(dir, { day, machine });
      if (!existsSync(file)) continue;
      try {
        let raw;
        try {
          raw = JSON.parse(readFileSync(file, "utf8"));
        } catch {
          refuse("file", "not JSON");
        }
        const { v, ...d } = isObj(raw) ? raw : {};
        if (v !== 1) refuse("v", "not 1");
        const x = checkDay(d, "file", config);
        if (x.day !== day || x.machine !== machine) refuse("file", "day or machine is not the one of its path");
        records.push(x);
      } catch (err) {
        if (!(err instanceof SignalError)) throw err;
        invalid.push({ file: `${day}/${machine}.json`, why: err.message });
      }
    }
  }
  return { records, invalid };
}
