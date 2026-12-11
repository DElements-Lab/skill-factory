// What the two candidate sources of Loop A share: select-skills (GitHub SKILL.md files the library links or the other
// Drive sources name) and draft-skills (knowledge skills drafted from library videos). Config checked at the boundary,
// the library and the other sources read live, the read-only GitHub token, the day's room, layers 1 and 3 by import-manual, and the duplicate corpus (layer 1b).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { driveSession, FILE_ID_RE, readDriveFile } from "./drive.mjs";
import { parseLibrary, unescapeMarkdown } from "./links.mjs";
import { githubRepos, normalise } from "./skillfile.mjs";
import { parseSlug } from "./upstream.mjs";
import { zipEntries } from "./zip.mjs";
import { auditLevels } from "./audit.mjs";
import { checkIntake } from "./issues.mjs";
import { skillsInDir } from "./dedup.mjs";
import { corpusFromCatalog } from "./catalog.mjs";
import { expandHome, gitRunner, publishedOn } from "./publish.mjs";
import { checkSources } from "./adapters/index.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const IMPORT_MANUAL = join(ROOT, "bin/import-manual.mjs");
const DRIVE_READONLY = "https://www.googleapis.com/auth/drive.readonly";
// Printable ASCII without spaces: GitHub fixes the prefixes of its tokens, not their length or alphabet.
export const GITHUB_TOKEN_RE = /^[\x21-\x7e]{20,2048}$/;
const LABEL_RE = /^[a-z0-9-]{1,40}$/;
const REPO_SOURCE_KEYS = new Set(["label", "folderId", "file", "github", "ref", "path", "name", "files", "unzip", "role"]);
// A path inside a repository and a branch, tag or commit: plain segments, no "..", nothing that could leave the repository.
const REPO_PATH_RE = /^(?!.*(^|\/)\.\.?(\/|$))[\w.-]+(\/[\w.-]+)*$/;
const REF_RE = /^(?!.*\.\.)(?!\/)[\w./-]{1,100}$/;
const message = (err) => String(err?.message ?? err).replace(/\s+/g, " ").slice(0, 200);

/** sources.json, checked so a typo stops the run instead of weakening a gate. Throws "sources: <what>". */
export function loadSources(path) {
  const s = JSON.parse(readFileSync(path, "utf8"));
  const need = (cond, what) => {
    if (!cond) throw new Error(`sources: ${what}`);
  };
  const positive = (v) => Number.isInteger(v) && v > 0;
  const count = (v) => Number.isInteger(v) && v >= 0;
  const strings = (v) => Array.isArray(v) && v.every((x) => typeof x === "string" && x);
  const regex = (v) => {
    try {
      return typeof v === "string" && Boolean(v) && Boolean(new RegExp(v));
    } catch {
      return false;
    }
  };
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
  need(s.corpus && typeof s.corpus.targetRepos === "boolean" && strings(s.corpus.localDirs)
    && (s.corpus.catalog === undefined || s.corpus.catalog === null || (typeof s.corpus.catalog === "string" && Boolean(s.corpus.catalog))), "corpus");
  need(!s.corpus.targetRepos || typeof s.github.tokenFile === "string", "corpus.targetRepos needs github.tokenFile (the repos are private)");
  need(s.dedup && s.dedup.duplicateAt > 0 && s.dedup.duplicateAt <= 1 && count(s.dedup.similarShown), "dedup");
  // Layer 1c (lib/graph.mjs): refuses without a model only with both thresholds, set from K5's measurements.
  const share = (v) => v === null || v === undefined || (typeof v === "number" && v > 0 && v <= 1);
  const set = (v) => typeof v === "number";
  need(share(s.dedup.structureAt) && share(s.dedup.functionAt) && set(s.dedup.structureAt) === set(s.dedup.functionAt)
    && (!set(s.dedup.functionAt) || s.dedup.functionAt < s.dedup.duplicateAt)
    && (s.dedup.neighbours === undefined || positive(s.dedup.neighbours)),
  "dedup.structureAt / functionAt: both null or both in (0, 1], functionAt below duplicateAt; dedup.neighbours a positive count");
  need(s.select && ["perTarget", "unrouted", "perSourceRepo", "maxPerRun"].every((k) => count(s.select[k]))
    && positive(s.select.maxErrors) && positive(s.select.inFlightDays) && positive(s.select.errorCooldownDays) && s.select.errorCooldownDays <= 3650
    && positive(s.select.maxRepos), "select");
  // Audit ranks (lib/audit.mjs): data, so a level is renamed or rescored without touching code.
  const p = s.select.priority;
  need(p === undefined || (p && typeof p === "object" && typeof p.column === "string" && p.column.trim() && count(p.unknown) && p.unknown <= 100
    && p.levels && typeof p.levels === "object" && Object.keys(p.levels).length
    && Object.entries(p.levels).every(([k, v]) => k.trim() && count(v) && v <= 100)
    && (p.candidateAt === undefined || (count(p.candidateAt) && p.candidateAt <= 100))),
  "select.priority: column (text), levels (text -> score 0..100), unknown (score 0..100), candidateAt (optional score 0..100)");
  // Other files naming GitHub repositories: a Drive folder's newest files by name, one file of a GitHub repository (the
  // Audit), or one local file (tests, offline).
  need(s.repoSources === undefined || Array.isArray(s.repoSources), "repoSources must be a list");
  const labels = new Set();
  for (const [i, r] of (s.repoSources ?? []).entries()) {
    const what = `repoSources[${i}]`;
    need(r && typeof r === "object" && Object.keys(r).every((k) => REPO_SOURCE_KEYS.has(k)), `${what}: only ${[...REPO_SOURCE_KEYS].join(", ")}`);
    need(typeof r.label === "string" && LABEL_RE.test(r.label) && !labels.has(r.label), `${what}.label (a-z, 0-9 and -, unique)`);
    labels.add(r.label);
    need([r.folderId, r.file, r.github].filter((v) => v !== undefined).length === 1, `${what}: one of folderId, file or github`);
    need(r.github !== undefined || (r.ref === undefined && r.path === undefined), `${what}: ref and path only with github`);
    if (r.file !== undefined) need(typeof r.file === "string" && r.file && r.name === undefined && r.files === undefined, `${what}: file (a path), without name and files`);
    else if (r.github !== undefined) {
      let slug = false;
      try {
        slug = typeof r.github === "string" && Boolean(parseSlug(r.github));
      } catch {
        slug = false;
      }
      need(slug && typeof r.path === "string" && REPO_PATH_RE.test(r.path) && (r.ref === undefined || (typeof r.ref === "string" && REF_RE.test(r.ref)))
        && r.name === undefined && r.files === undefined, `${what}: github (owner/repo), path (inside the repository), ref (optional), without name and files`);
    } else need(typeof r.folderId === "string" && FILE_ID_RE.test(r.folderId) && regex(r.name) && positive(r.files), `${what}: folderId, name (a regular expression), files`);
    need(r.unzip === undefined || regex(r.unzip), `${what}.unzip (a regular expression)`);
    need(r.role === undefined || r.role === "mentions" || (r.role === "priority" && p !== undefined),
      `${what}.role: mentions (the default) or priority (needs select.priority)`);
  }
  // The source list of draft-skills (lib/adapters/).
  if (s.sources !== undefined) checkSources(s.sources);
  // Issue requests on the department repositories (lib/issues.mjs).
  checkIntake(s.intake);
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
    throw Object.assign(new Error(`library has ${records.length} records, expected at least ${sources.library.minRecords} (format changed?); nothing selected, state untouched`),
      { code: "LIBRARY_FORMAT" });
  }
  const buckets = Object.fromEntries(["repo", "long", "short"].map((b) => [b, records.filter((r) => r.bucket === b).length]));
  return { records, duplicateIds, buckets, drive };
}

/**
 * loadLibrary, except that a library Drive cannot give (unreadable, in the trash) leaves the run to the other sources:
 * no records, and `missing` says why. A local file and a library in a changed format still fail.
 */
export async function loadLibraryOrNone(sources, libraryFile) {
  try {
    return { ...(await loadLibrary(sources, libraryFile)), missing: null };
  } catch (err) {
    if (libraryFile || err?.code === "LIBRARY_FORMAT") throw err;
    return { records: [], duplicateIds: [], buckets: { repo: 0, long: 0, short: 0 }, drive: null,
      missing: String(err?.message ?? err).slice(0, 300) };
  }
}

/**
 * Repositories the other files of `repoSources` name (research notes, analysis exports): they join the library's as
 * candidates, after them in rank. A source is the newest `files` files of a Drive folder whose name matches `name` (for
 * a zip archive, the entries matching `unzip`), or one local file. Only repository names are kept, nothing is saved. A
 * file or source that cannot be read is reported and skipped: the library (read before, fatal when it fails) still
 * makes a run on its own. A source keeps at most `select.maxRepos` repositories (the first it names), so the files of
 * a folder anyone with edit rights can fill never grow the run past what the cap could look up.
 * A `github` source is one file of a repository, read through the contents API with the read-only token: the Audit's
 * `data/audit.json` lives in a private repository.
 * A source with role "priority" (the Audit) gives repositories a score (lib/audit.mjs). With select.priority.candidateAt
 * set, those scoring that much or more are candidates as well, best first, at most select.maxRepos; the rest are only
 * ranked. One whose files have no `repos` list holding the column fails, so every repository stays neutral.
 * @param {{ fetchFn?: typeof fetch, now?: () => number, token?: string | null }} options  token: the read-only GitHub token
 * @returns {Promise<{ mentions: Map<string, string[]>, audit: Map<string, { level: string, score: number, source: string }>,
 *   report: object[] }>} mentions: slug -> labels of the sources naming it; audit: slug -> its best Audit level
 */
export async function loadRepoSources(sources, { fetchFn, now, token = null } = {}) {
  const maxBytes = sources.drive.maxBytes;
  const mentions = new Map();
  const audit = new Map();
  const report = [];
  // Promises, so a token or a listing that fails is not asked for again by the next source of the same folder.
  const listings = new Map();
  let session = null;
  for (const src of sources.repoSources ?? []) {
    const cap = sources.select.maxRepos;
    const priority = src.role === "priority";
    const row = { label: src.label, ...(priority ? { role: "priority", lists: 0, unknownLevels: [] } : {}), files: [], repos: 0 };
    report.push(row);
    const found = new Set();
    const levels = new Map();
    const read = (body) => {
      let texts = [body.toString("utf8")];
      if (src.unzip) {
        const entries = zipEntries(body, { match: new RegExp(src.unzip), maxBytes });
        if (!entries.length) throw new Error("no entry matches unzip");
        texts = entries.map((e) => e.data.toString("utf8"));
      }
      if (priority) {
        const got = auditLevels(texts.map((t) => normalise(t)), sources.select.priority);
        row.lists += got.lists;
        row.unknownLevels = [...new Set([...row.unknownLevels, ...got.unknownLevels])].slice(0, 10);
        for (const [r, v] of got.levels) if (!levels.has(r) || v.score > levels.get(r).score) levels.set(r, v);
        return got.levels.size;
      }
      const named = new Set(texts.flatMap((t) => githubRepos(unescapeMarkdown(normalise(t)))));
      for (const r of named) {
        if (found.size < cap || found.has(r)) found.add(r);
        else row.truncated = true;
      }
      return named.size;
    };
    // A file that cannot be read is noted on its entry; the source's other files are still read.
    const readEntry = async (entry, load) => {
      row.files.push(entry);
      try {
        const { body, ...meta } = await load();
        Object.assign(entry, meta, { repos: read(body) });
      } catch (err) {
        entry.error = message(err);
      }
    };
    try {
      if (src.github) {
        const ref = src.ref ?? null;
        await readEntry({ name: `${src.github}/${src.path}${ref ? `@${ref}` : ""}` },
          () => readGithubFile({ ...sources.github, fetchFn, token, maxBytes }, src.github, src.path, ref));
      } else if (src.file) {
        const path = expandHome(src.file);
        await readEntry({ name: basename(src.file) }, () => {
          const size = statSync(path).size;
          if (size > maxBytes) throw new Error(`file is ${size} bytes, limit ${maxBytes}`);
          return { body: readFileSync(path), size };
        });
      } else {
        session ??= driveSession({ ...sources.drive, keyFile: expandHome(sources.drive.keyFile), fetchFn, now });
        const drive = await session;
        if (!listings.has(src.folderId)) listings.set(src.folderId, drive.listFolder(src.folderId));
        const listing = await listings.get(src.folderId);
        const name = new RegExp(src.name);
        // Newest first; the name breaks ties so the choice does not depend on the order Drive lists them in.
        const matched = listing.filter((f) => typeof f?.name === "string" && name.test(f.name))
          .sort((a, b) => String(b.createdTime).localeCompare(String(a.createdTime)) || b.name.localeCompare(a.name));
        row.matched = matched.length;
        // A renamed export would otherwise read nothing, night after night, without a word.
        if (!matched.length) throw new Error("no file in the folder matches");
        if (matched.length > src.files) row.warning = `${matched.length} files match, only the newest ${src.files} read`;
        for (const f of matched.slice(0, src.files)) {
          await readEntry({ name: f.name, id: f.id ?? null, createdTime: f.createdTime ?? null }, async () => {
            const { meta, body } = await drive.download(f, maxBytes);
            return { body, size: meta.size, md5: meta.md5 };
          });
        }
      }
      // A renamed column would otherwise rank every repository neutral, night after night, without a word.
      if (priority && !row.lists && row.files.some((f) => !f.error)) throw new Error(`no repos list has a "${sources.select.priority.column}" field`);
    } catch (err) {
      row.error = message(err);
    }
    if (priority) {
      row.repos = levels.size;
      for (const [r, v] of levels) if (!audit.has(r) || v.score > audit.get(r).score) audit.set(r, { ...v, source: src.label });
      const at = sources.select.priority.candidateAt;
      if (at === undefined) continue;
      // The Audit's better levels are candidates too (user's choice 09/12), best first so the cap keeps the best.
      const best = [...levels].filter(([, v]) => v.score >= at).sort(([a, x], [b, y]) => y.score - x.score || a.localeCompare(b));
      for (const [r] of best.slice(0, cap)) found.add(r);
      row.candidates = found.size;
      if (best.length > cap) row.truncated = true;
    } else row.repos = found.size;
    for (const r of found) mentions.set(r, [...(mentions.get(r) ?? []), src.label]);
  }
  return { mentions, audit, report };
}

/**
 * One file of a GitHub repository through the contents API (raw), at most maxBytes. The token, when there is one, goes
 * only to apiBase. A 404 on a private repository usually means the token cannot see it.
 */
export async function readGithubFile({ apiBase, timeoutMs, fetchFn, token, maxBytes }, slug, path, ref) {
  const { owner, repo } = parseSlug(slug);
  const url = `${apiBase}/repos/${owner}/${repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}`
    + `${ref ? `?ref=${encodeURIComponent(ref)}` : ""}`;
  const res = await (fetchFn ?? fetch)(url, {
    headers: { accept: "application/vnd.github.raw", "x-github-api-version": "2022-11-28", "user-agent": "skill-factory",
      ...(token ? { authorization: `Bearer ${token}` } : {}) },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const hint = res.status === 404 ? (token ? " (not there, or the read token cannot see the repository)" : " (not there, or private: no read token)") : "";
    throw new Error(`GitHub ${res.status}${hint}`);
  }
  const declared = Number(res.headers.get("content-length"));
  if (declared > maxBytes) throw new Error(`file is ${declared} bytes, limit ${maxBytes}`);
  const body = Buffer.from(await res.arrayBuffer());
  if (body.length > maxBytes) throw new Error(`file is ${body.length} bytes, limit ${maxBytes}`);
  return { body, size: body.length };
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
 * Every skill a new one must not duplicate: the company catalog (`corpus.catalog`, catalog/ of the state branch: every
 * skill repo with structure and function cards, M2), the department repos (`corpus.targetRepos`: shallow clones with
 * the read-only token, where no catalog is given), the skills on this Mac (`corpus.localDirs`), and earlier selections of either source that are closed or still on their way to
 * the factory. One free to be selected again is left out, or it would be the duplicate of itself (or block a newer
 * version of its file).
 * @param {Map<string, { lastSelected: object|null, closed: boolean, inFlight: boolean }>} keys candidateStates(...).keys
 */
export async function buildCorpus({ sources, config, work, keys }) {
  const corpus = [];
  if (sources.corpus.catalog) {
    const published = config.stateFile && existsSync(expandHome(config.stateFile))
      ? readFileSync(expandHome(config.stateFile), "utf8").split("\n").filter((l) => l.trim()).flatMap((l) => {
        try { return [JSON.parse(l)]; } catch { return []; } // a torn line of the state file: the catalog still has the rest
      }) : [];
    corpus.push(...corpusFromCatalog(expandHome(sources.corpus.catalog), published));
  }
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
