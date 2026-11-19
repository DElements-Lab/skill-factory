// What the two candidate sources of Loop A share: select-skills (GitHub SKILL.md files the library links) and
// draft-skills (knowledge skills drafted from library videos). Config checked at the boundary, the library read live,
// the read-only GitHub token, the day's room, layers 1 and 3 by import-manual, and the duplicate corpus (layer 1b).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readDriveFile } from "./drive.mjs";
import { parseLibrary } from "./links.mjs";
import { skillsInDir } from "./dedup.mjs";
import { expandHome, gitRunner, publishedOn } from "./publish.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const IMPORT_MANUAL = join(ROOT, "bin/import-manual.mjs");
const DRIVE_READONLY = "https://www.googleapis.com/auth/drive.readonly";
const GITHUB_TOKEN_RE = /^[A-Za-z0-9_]{20,255}$/;

/** sources.json, checked so a typo stops the run instead of weakening a gate. Throws "sources: <what>". */
export function loadSources(path) {
  const s = JSON.parse(readFileSync(path, "utf8"));
  const need = (cond, what) => {
    if (!cond) throw new Error(`sources: ${what}`);
  };
  const positive = (v) => Number.isInteger(v) && v > 0;
  const count = (v) => Number.isInteger(v) && v >= 0;
  const strings = (v) => Array.isArray(v) && v.every((x) => typeof x === "string" && x);
  // Plain http only for a test server on this machine; the token never leaves over it to anything else.
  const base = /^(https:\/\/[a-z0-9.-]+|http:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?)(\/[\w.-]+)*$/;
  need(s.drive && typeof s.drive.fileId === "string" && typeof s.drive.keyFile === "string" && positive(s.drive.maxBytes)
    && positive(s.drive.timeoutMs), "drive");
  need(s.drive.scope === DRIVE_READONLY, `drive.scope must be ${DRIVE_READONLY}`);
  need(s.library && positive(s.library.minRecords) && count(s.library.longSeconds) && count(s.library.longTranscriptChars), "library");
  need(s.github && base.test(s.github.apiBase ?? "") && base.test(s.github.rawBase ?? "") && positive(s.github.timeoutMs)
    && positive(s.github.concurrency) && (s.github.tokenFile === null || typeof s.github.tokenFile === "string"), "github");
  need(strings(s.licences) && s.licences.length > 0, "licences");
  need(positive(s.maxIdleDays) && positive(s.maxSkillBytes) && positive(s.maxLicenceBytes) && strings(s.standaloneIgnore),
    "maxIdleDays / maxSkillBytes / maxLicenceBytes / standaloneIgnore");
  need(s.corpus && typeof s.corpus.targetRepos === "boolean" && strings(s.corpus.localDirs), "corpus");
  need(!s.corpus.targetRepos || typeof s.github.tokenFile === "string", "corpus.targetRepos needs github.tokenFile (the repos are private)");
  need(s.dedup && s.dedup.duplicateAt > 0 && s.dedup.duplicateAt <= 1 && count(s.dedup.similarShown), "dedup");
  need(s.select && ["perTarget", "unrouted", "perSourceRepo", "maxPerRun"].every((k) => count(s.select[k]))
    && positive(s.select.maxErrors) && positive(s.select.inFlightDays) && positive(s.select.errorCooldownDays) && s.select.errorCooldownDays <= 3650, "select");
  need(typeof s.stateFile === "string" && s.stateFile, "stateFile");
  return s;
}

/** The factory.json fields the sources use. Throws "config: <what>". */
export function loadFactoryConfig(path) {
  const c = JSON.parse(readFileSync(path, "utf8"));
  const need = (cond, what) => {
    if (!cond) throw new Error(`config: ${what}`);
  };
  need(typeof c.owner === "string" && /^[\w.-]+$/.test(c.owner), "owner");
  need(c.targets && Object.hasOwn(c.targets, "common") && Object.values(c.targets).every((r) => /^[\w.-]+$/.test(r)), "targets");
  need(typeof c.autoGroup === "string" && typeof c.rejectedFile === "string" && typeof c.git?.askpass === "string", "autoGroup / rejectedFile / git.askpass");
  need(Number.isInteger(c.maxNewSkillsPerDay) && typeof c.stateFile === "string", "maxNewSkillsPerDay / stateFile");
  need(typeof c.rulesFile === "string" && Array.isArray(c.allowedCodeLanguages) && typeof c.pauseFile === "string", "rulesFile / allowedCodeLanguages / pauseFile");
  return c;
}

/**
 * The read-only GitHub token. Checked before use: a malformed value would otherwise surface inside an HTTP library
 * error message, and the factory's write token must never be used for reading, whatever file it was copied or linked to.
 */
export function loadReadToken(tokenFile, writeTokenFile) {
  const path = expandHome(tokenFile);
  const writePath = writeTokenFile ? expandHome(writeTokenFile) : null;
  if (path === writePath || /github-write-token$/.test(path)) throw new Error("sources: github.tokenFile must be the read-only token, not the write token");
  const token = readFileSync(path, "utf8").trim();
  if (!GITHUB_TOKEN_RE.test(token)) throw new Error(`${tokenFile}: does not look like a GitHub token (value not shown)`);
  // The same file under another name (link) by device and inode; a copy by content. A write token this user cannot
  // read (or reach: a folder it may not enter) cannot have been copied or linked by this user either, so it is only noted.
  let writeStat = null;
  try {
    writeStat = writePath ? statSync(writePath, { throwIfNoEntry: false }) ?? null : null;
  } catch (err) {
    console.error(`note: ${writeTokenFile} not reachable (${err.code ?? "error"}), not compared`);
  }
  if (writeStat) {
    const readStat = statSync(path);
    let writeText = "";
    try {
      writeText = readFileSync(writePath, "utf8");
    } catch (err) {
      console.error(`note: ${writeTokenFile} not readable (${err.code ?? "error"}), compared by file identity only`);
    }
    const sameFile = readStat.ino !== 0 && readStat.dev === writeStat.dev && readStat.ino === writeStat.ino;
    if (sameFile || writeText.includes(token)) {
      throw new Error(`sources: ${tokenFile} holds the same token as git.tokenFile (the write token); use the read-only token (value not shown)`);
    }
  }
  return token;
}

/**
 * The library, live from Drive (nothing saved) or from a local file (tests, offline checks). Too few records means the
 * export format changed: it throws before anything is selected or recorded.
 */
export async function loadLibrary(sources, libraryFile) {
  let text;
  let drive = null;
  if (libraryFile) text = readFileSync(libraryFile, "utf8");
  else {
    const read = await readDriveFile({ ...sources.drive, keyFile: expandHome(sources.drive.keyFile) });
    text = read.text;
    drive = read.meta;
  }
  const { records, duplicateIds } = parseLibrary(text, sources.library);
  if (records.length < sources.library.minRecords) {
    throw new Error(`library has ${records.length} records, expected at least ${sources.library.minRecords} (format changed?); nothing selected, state untouched`);
  }
  const buckets = Object.fromEntries(["repo", "long", "short"].map((b) => [b, records.filter((r) => r.bucket === b).length]));
  return { records, duplicateIds, buckets, drive };
}

/**
 * New skills the factory may still release today (its published.jsonl), minus every selection still on its way to it
 * from either source, whatever day it was made; none while the pause file is there, since the factory would only defer
 * them again after spending AI turns on them.
 * @param {Map<string, { inFlight: boolean }>} keys candidateStates(...).keys
 */
export function dailyRoom(config, keys, date) {
  const inFlight = [...keys.values()].filter((s) => s.inFlight).length;
  const paused = existsSync(expandHome(config.pauseFile));
  const room = paused ? 0 : Math.max(0, config.maxNewSkillsPerDay - publishedOn(expandHome(config.stateFile), date) - inFlight);
  return { inFlight, paused, room };
}

const safeName = (s) => s.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(0, 120);

function importManual(drafts, staged, { configPath, origin }) {
  const run = spawnSync(process.execPath, [IMPORT_MANUAL, drafts, "--out", staged, "--config", configPath, "--origin", origin],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (!existsSync(join(staged, "report.json"))) throw new Error(`import-manual failed: ${String(run.stderr || run.stdout || run.error).slice(-400)}`);
  return JSON.parse(readFileSync(join(staged, "report.json"), "utf8")).results;
}

/**
 * import-manual on no drafts at all: it loads the factory config, routing table, text rules and rejected list, so a
 * broken one stops the caller before it spends anything (an AI turn) on drafts that could never be staged.
 */
export function preflightImport({ work, configPath, origin }) {
  const drafts = join(work, "preflight-drafts");
  mkdirSync(drafts, { recursive: true });
  importManual(drafts, join(work, "preflight-out"), { configPath, origin });
}

/**
 * Layers 1 and 3 by import-manual itself (no second copy of the checks). It refuses a second draft with the same name in
 * one run, so same-name drafts go to separate runs and the duplicate check after it chooses between them.
 * Sets on each item either status "staged" with slug, target, stagedDir and layer3 (import-manual's result), or with a
 * reason: "refused-not-a-skill" / "refused-layer3" (the draft's fault), or "error-layer3" when import-manual could not
 * check that draft (a file error, no result for it), which says nothing about the draft. Throws when import-manual
 * itself fails.
 * @param {{ key: string, name: string|null, text: string, label: string }[]} items in rank order; `label` names the draft file
 * @param {{ work: string, configPath: string, origin: "manual-import"|"generated" }} o
 */
export function importInGroups(items, { work, configPath, origin }) {
  const groups = [];
  for (const c of items) {
    const name = c.name ?? `\0${c.key}`;
    let g = groups.find((x) => !x.names.has(name));
    if (!g) groups.push((g = { names: new Set(), items: [] }));
    g.names.add(name);
    g.items.push(c);
  }
  for (const [gi, g] of groups.entries()) {
    const drafts = join(work, `drafts-${gi + 1}`);
    const staged = join(work, `layer3-${gi + 1}`);
    mkdirSync(drafts, { recursive: true });
    for (const [i, c] of g.items.entries()) {
      c.file = `${String(i + 1).padStart(4, "0")}-${safeName(c.label)}.md`;
      writeFileSync(join(drafts, c.file), c.text);
    }
    const byFile = new Map(importManual(drafts, staged, { configPath, origin }).map((r) => [r.file, r]));
    for (const c of g.items) {
      const r = byFile.get(c.file);
      if (r?.status === "staged") Object.assign(c, { status: "staged", slug: r.slug, target: r.target, stagedDir: join(staged, r.dir), layer3: r });
      else if (r?.status === "not-a-skill" || r?.status === "refused") {
        [c.status, c.reason] = [r.status === "not-a-skill" ? "refused-not-a-skill" : "refused-layer3", r.reason ?? ((r.fails ?? []).join("; ") || "refused")];
      } else [c.status, c.reason] = ["error-layer3", r ? `import-manual ${r.status}: ${r.reason ?? "no reason"}` : "no import-manual result"];
    }
  }
}

/** Where an earlier selection came from, for duplicate reasons and PROVENANCE.md; the same test as lib/state.mjs lineKey. */
const selectedWhere = (l) => `selected ${l.date} ${l.repo == null && typeof l.video === "string" ? `video ${l.video}` : `${l.repo}/${l.path}`}`;

/**
 * Every skill a new one must not duplicate: the department repos (shallow clones with the read-only token), the skills
 * on this Mac (`corpus.localDirs`), and earlier selections of either source that are closed or still on their way to
 * the factory. One free to be selected again is left out, or it would be the duplicate of itself (or block a newer
 * version of its file).
 * @param {Map<string, { lastSelected: object|null, closed: boolean, inFlight: boolean }>} keys candidateStates(...).keys
 */
export async function buildCorpus({ sources, config, work, keys }) {
  const corpus = [];
  if (sources.corpus.targetRepos) {
    const git = gitRunner({ tokenFile: sources.github.tokenFile, askpass: config.git.askpass });
    for (const repo of new Set(config.dedupRepos ?? Object.values(config.targets))) {  // every repo the Macs install from
      const dir = join(work, "corpus", repo);
      await git(["clone", "--quiet", "--depth", "1", `https://github.com/${config.owner}/${repo}.git`, dir]);
      corpus.push(...skillsInDir(dir, repo));
    }
  }
  for (const d of sources.corpus.localDirs) {
    if (!existsSync(expandHome(d))) throw new Error(`corpus directory not found: ${d} (fix corpus.localDirs in sources.json)`);
    corpus.push(...skillsInDir(expandHome(d), d));
  }
  for (const s of keys.values()) {
    const l = s.lastSelected;
    if (l && (s.closed || s.inFlight)) corpus.push({ name: l.name, description: l.description ?? "", blob: l.blob, where: selectedWhere(l), kind: "selected" });
  }
  return corpus;
}
