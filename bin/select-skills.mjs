#!/usr/bin/env node
// Loop A, first step: pick existing SKILL.md files from the GitHub repositories the Facebook library links, by script
// only. Reads the library live from Drive; keeps repositories with an allowed licence that are still maintained; lists
// their standalone SKILL.md files; runs them through import-manual (layers 1 and 3); drops duplicates of skills that
// already exist; stages at most the configured number per department for factory.mjs (layers 4-6). Nothing is pushed.
// Usage: node bin/select-skills.mjs --out <new-or-empty-dir> [--record] [--library <file>] [--sources <json>] [--config <json>]
//   --record   remember the selected candidates in the state file (default: dry run). factory.mjs --publish adds what it
//              decided; a candidate released or refused is never selected again, one deferred or failed is selected first
//   --library  read the library from a local file instead of Drive (tests, offline checks)
import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { normalise, parseSkill } from "../lib/skillfile.mjs";
import { loadRejected, loadRules, scanText } from "../lib/checks.mjs";
import { readDriveFile } from "../lib/drive.mjs";
import { parseLibrary, reposByVideo } from "../lib/links.mjs";
import { githubClient, licenceGate, mapLimit, readBlob, repoInfo, skillFiles } from "../lib/upstream.mjs";
import { findDuplicates, skillsInDir } from "../lib/dedup.mjs";
import { expandHome, gitRunner, publishedOn } from "../lib/publish.mjs";
import { appendLines, candidateStates, readState, stateKey } from "../lib/state.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const IMPORT_MANUAL = join(ROOT, "bin/import-manual.mjs");
const DRIVE_READONLY = "https://www.googleapis.com/auth/drive.readonly";
const GITHUB_TOKEN_RE = /^[A-Za-z0-9_]{20,255}$/;
const die = (msg, code = 1) => {
  console.error(`ERROR ${msg}`);
  process.exit(code);
};
const option = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const message = (err) => String(err?.message ?? err).replace(/\s+/g, " ").slice(0, 200);
// Text written into PROVENANCE.md (installed next to the skill) keeps plain name and path characters only. Free text
// (names and places of similar skills) is cleaned and cut; identifiers checked earlier (owner/repo, tree path, SHA,
// SPDX id, date, URL built from them) are written whole, since a cut pin points at the wrong file.
const code = (s) => `\`${String(s).replace(/[^\w.@+:/-]+/g, " ").trim().slice(0, 160)}\``;
const ident = (s) => {
  if (!/^[\w.@+:/-]{1,1024}$/.test(String(s))) throw new Error(`not a plain identifier: ${code(s)}`);
  return `\`${s}\``;
};
const safeName = (s) => s.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(0, 120);

/** Validate sources.json at the boundary: a typo stops the run instead of weakening a gate. */
function loadSources(path) {
  const s = JSON.parse(readFileSync(path, "utf8"));
  const need = (cond, what) => cond || die(`sources: ${what}`);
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

function loadFactoryConfig(path) {
  const c = JSON.parse(readFileSync(path, "utf8"));
  const need = (cond, what) => cond || die(`config: ${what}`);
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
function loadToken(tokenFile, writeTokenFile) {
  const path = expandHome(tokenFile);
  const writePath = writeTokenFile ? expandHome(writeTokenFile) : null;
  if (path === writePath || /github-write-token$/.test(path)) die("sources: github.tokenFile must be the read-only token, not the write token");
  const token = readFileSync(path, "utf8").trim();
  if (!GITHUB_TOKEN_RE.test(token)) die(`${tokenFile}: does not look like a GitHub token (value not shown)`);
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
      die(`sources: ${tokenFile} holds the same token as git.tokenFile (the write token); use the read-only token (value not shown)`);
    }
  }
  return token;
}

/**
 * At most `perTarget` per department (`unrouted` for skills the routing table could not place), `perSourceRepo` per
 * repository and `maxPerRun` in all. Inside a department repositories take turns, so one large pack cannot fill it;
 * departments take turns for the run limit, and the per-repository count only moves when a skill is really chosen.
 * @param {object[]} items staged candidates in rank order
 */
function pickCapped(items, { perTarget, unrouted, perSourceRepo, maxPerRun }) {
  const buckets = new Map();
  for (const c of items) {
    const bucket = c.target ?? "unrouted";
    if (!buckets.has(bucket)) buckets.set(bucket, new Map());
    const repos = buckets.get(bucket);
    if (!repos.has(c.repo)) repos.set(c.repo, []);
    repos.get(c.repo).push(c);
  }
  const queues = [...buckets].map(([bucket, repos]) => {
    const byRepo = [...repos.values()];
    const order = [];
    for (let round = 0; byRepo.some((q) => q.length > round); round++) for (const q of byRepo) if (q[round]) order.push(q[round]);
    return { cap: bucket === "unrouted" ? unrouted : perTarget, order, next: 0, taken: 0 };
  });
  const perRepo = new Map();
  const chosen = [];
  for (let progress = true; progress && chosen.length < maxPerRun;) {
    progress = false;
    for (const q of queues) {
      if (chosen.length >= maxPerRun || q.taken >= q.cap) continue;
      while (q.next < q.order.length && (perRepo.get(q.order[q.next].repo) ?? 0) >= perSourceRepo) q.next++;
      const c = q.order[q.next];
      if (!c) continue;
      q.next++;
      q.taken++;
      perRepo.set(c.repo, (perRepo.get(c.repo) ?? 0) + 1);
      chosen.push(c);
      progress = true;
    }
  }
  return new Set(chosen);
}

function upstreamSection(c, info, licenceFiles, dedup, date) {
  const closest = c.similar.length ? c.similar.map((s) => `${code(s.name)} in ${code(s.where)}: ${s.score}`).join("; ") : "nothing to compare";
  // The licence text is not quoted here: the files themselves sit next to the skill, checked like skill text.
  const shipped = licenceFiles.map((f) => `${ident(f.path)} blob ${ident(f.sha)}`).join("; ");
  return `
## Upstream (select-skills, run ${date})
- Repository: ${ident(`https://github.com/${info.fullName}`)}; licence ${ident(info.licence)}; last push ${ident(String(info.pushedAt).slice(0, 10))}; ${info.stars} stars
- File: ${ident(c.path)} at commit ${ident(c.commit)}, blob ${ident(c.blob)}
- Pinned URL: ${ident(`https://github.com/${info.fullName}/blob/${c.commit}/${c.path}`)}
- Licence files shipped with the skill, from the repository root at that commit: ${shipped}
- Library videos linking the repository: ${c.videoIds.join(", ")}

## Duplicate check (script, before AI; refused at ${dedup.duplicateAt})
- Closest: ${closest}
`;
}

const out = option("--out");
if (!out || out.startsWith("--")) die("usage: select-skills.mjs --out <dir> [--record] [--library <file>] [--sources <file>] [--config <file>]", 2);
if (existsSync(out) && readdirSync(out).length) die(`output directory is not empty: ${out}`, 2);
const configPath = resolve(option("--config") ?? join(ROOT, "config/factory.json"));
const config = loadFactoryConfig(configPath);
const sources = loadSources(resolve(option("--sources") ?? join(ROOT, "config/sources.json")));
const record = process.argv.includes("--record");
const libraryFile = option("--library");
const now = Date.now();
const date = new Date(now).toISOString().slice(0, 10);
const selectRun = new Date(now).toISOString().replace(/[-:T.Z]/g, "").slice(0, 14); // lib/state.mjs SELECT_RUN_RE
const work = join(out, "work");
mkdirSync(out, { recursive: true });

try {
  // 1. The library, live.
  let library;
  let drive = null;
  if (libraryFile) library = readFileSync(libraryFile, "utf8");
  else {
    const read = await readDriveFile({ ...sources.drive, keyFile: expandHome(sources.drive.keyFile) });
    library = read.text;
    drive = read.meta;
  }
  const { records, duplicateIds } = parseLibrary(library, sources.library);
  if (records.length < sources.library.minRecords) {
    die(`library has ${records.length} records, expected at least ${sources.library.minRecords} (format changed?); nothing selected, state untouched`);
  }
  const buckets = Object.fromEntries(["repo", "long", "short"].map((b) => [b, records.filter((r) => r.bucket === b).length]));
  const videosOf = reposByVideo(records);

  // 2. Layer 1 on the source repositories: rejected list, licence allowlist, archived, last push.
  const rejected = loadRejected(readFileSync(resolve(ROOT, config.rejectedFile), "utf8"), config.rejectedFile);
  const token = sources.github.tokenFile ? loadToken(sources.github.tokenFile, config.git.tokenFile ?? "") : null;
  const gh = githubClient({ ...sources.github, token });
  const repoRows = await mapLimit([...videosOf.keys()], sources.github.concurrency, async (slug) => {
    if (rejected.has(slug)) return { slug, status: "refused", reason: "on the rejected list" };
    try {
      const info = await repoInfo(gh, slug);
      if (!info.missing && rejected.has(info.slug)) return { slug, status: "refused", reason: `now ${info.slug}, which is on the rejected list` };
      const rejectedParent = info.forkOf?.find((p) => rejected.has(p));
      if (rejectedParent) return { slug, status: "refused", reason: `fork of ${rejectedParent}, which is on the rejected list` };
      const reason = licenceGate(info, { licences: sources.licences, maxIdleDays: sources.maxIdleDays, now });
      return { slug, info, status: reason ? "refused" : "ok", reason };
    } catch (err) {
      return { slug, status: "error", reason: message(err) };
    }
  });
  // A renamed repository can be linked under both names: list it once, with the videos of both.
  const repos = new Map();
  for (const row of repoRows.filter((r) => r.status === "ok")) {
    const seen = repos.get(row.info.slug);
    if (seen) seen.videoIds = [...new Set([...seen.videoIds, ...videosOf.get(row.slug)])];
    else repos.set(row.info.slug, { info: row.info, videoIds: videosOf.get(row.slug), row });
  }

  // 3. SKILL.md files of each repository, pinned to the commit.
  await mapLimit([...repos.values()], sources.github.concurrency, async (r) => {
    try {
      r.listing = await skillFiles(gh, r.info, { ignore: sources.standaloneIgnore });
      r.row.skills = r.listing.skills.length;
    } catch (err) {
      [r.row.status, r.row.reason] = ["error", message(err)];
    }
  });

  // Earlier selections and what the factory made of them (lib/state.mjs).
  const stateFile = expandHome(sources.stateFile);
  const state = readState(stateFile);
  const known = candidateStates(state.lines, { ...sources.select, today: date });
  const inFlight = [...known.keys.values()].filter((s) => s.inFlight).length;
  const candidates = [];
  for (const [slug, r] of repos) {
    if (!r.listing) continue;
    for (const s of r.listing.skills) {
      const c = { key: stateKey(slug, s.path, s.sha), repo: slug, path: s.path, blob: s.sha, commit: r.listing.commit, licence: r.info.licence,
        videoIds: r.videoIds, similar: [], status: "listed" };
      const before = known.keys.get(c.key);
      if (before?.closed) [c.status, c.reason] = ["skipped-decided-before", before.final ? `factory: ${before.final}`
        : `${before.errors} factory errors${before.reopensOn ? `, tried again from ${before.reopensOn}` : ""}`];
      else if (before?.inFlight) [c.status, c.reason] = ["skipped-in-flight", `selected ${before.lastSelected.date}, no factory outcome yet`];
      else if (!s.plainPath) [c.status, c.reason] = ["refused-path", "path holds characters other than letters, digits and ._@+/-"];
      else if (!s.standalone) [c.status, c.reason] = ["refused-not-standalone", `${s.otherFiles} other files in its folder`];
      else if (s.ownLicence) [c.status, c.reason] = ["refused-own-licence", "its folder or a folder above it has a licence or NOTICE file that differs from the repository's"];
      else if (s.size > sources.maxSkillBytes) [c.status, c.reason] = ["refused-too-big", `${s.size} bytes`];
      if (c.status === "listed" && before) [c.retry, c.retryReason] = [true, before.last ?? "no factory outcome"];
      candidates.push(c);
    }
  }

  // 4. Fetch, verify against the blob SHA, read name and description.
  await mapLimit(candidates.filter((c) => c.status === "listed"), sources.github.concurrency, async (c) => {
    try {
      c.text = (await readBlob(gh, repos.get(c.repo).info, c.commit, { path: c.path, sha: c.blob })).toString("utf8");
      const skill = parseSkill(normalise(c.text));
      c.name = skill.fields.name ?? null;
      c.description = skill.fields.description ?? "";
      c.status = "fetched";
    } catch (err) {
      [c.status, c.reason] = ["error", message(err)];
    }
  });
  // Rank: skills selected before and not done (deferred, failed, lost) first, so the daily limit cannot starve them;
  // then repositories more videos link, stars, the most recent push; path keeps it deterministic.
  const rank = (a, b) => {
    const ia = repos.get(a.repo).info;
    const ib = repos.get(b.repo).info;
    return Number(Boolean(b.retry)) - Number(Boolean(a.retry)) || b.videoIds.length - a.videoIds.length || ib.stars - ia.stars || String(ib.pushedAt).localeCompare(String(ia.pushedAt))
      || a.repo.localeCompare(b.repo) || a.path.localeCompare(b.path);
  };
  const ranked = candidates.filter((c) => c.status === "fetched").sort(rank);

  // 5. Layers 1 and 3 by import-manual itself (no second copy of the checks). It refuses a second draft with the same
  // name in one run, so same-name drafts go to separate runs and the duplicate check below chooses between them.
  const groups = [];
  for (const c of ranked) {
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
      c.file = `${String(i + 1).padStart(4, "0")}-${safeName(`${c.repo}/${c.path}`)}.md`;
      writeFileSync(join(drafts, c.file), c.text);
    }
    const run = spawnSync(process.execPath, [IMPORT_MANUAL, drafts, "--out", staged, "--config", configPath], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (!existsSync(join(staged, "report.json"))) die(`import-manual failed: ${String(run.stderr || run.stdout || run.error).slice(-400)}`);
    const byFile = new Map(JSON.parse(readFileSync(join(staged, "report.json"), "utf8")).results.map((r) => [r.file, r]));
    for (const c of g.items) {
      const r = byFile.get(c.file);
      if (r?.status === "staged") Object.assign(c, { status: "staged", slug: r.slug, target: r.target, stagedDir: join(staged, r.dir), layer3: r });
      else [c.status, c.reason] = [r?.status === "not-a-skill" ? "refused-not-a-skill" : "refused-layer3", r?.reason ?? ((r?.fails ?? []).join("; ") || "no import-manual result")];
    }
  }

  // 6. The repository's root licence and NOTICE files travel with each skill (MIT, BSD and Apache-2.0 ask for the
  // notice to go with every copy). Pinned to the commit, checked against the blob SHA and scanned like skill text,
  // since an agent can read them; the bytes are shipped unchanged so the blob in PROVENANCE.md stays true. Before the
  // duplicate check: a skill that cannot ship must not take its name away from one that can.
  const scanOpts = { origin: "manual-import", rules: loadRules(readFileSync(resolve(ROOT, config.rulesFile), "utf8")), allowedCodeLanguages: config.allowedCodeLanguages };
  const stagedRanked = ranked.filter((c) => c.status === "staged");
  const licenceTexts = new Map(await mapLimit([...new Set(stagedRanked.map((c) => c.repo))], sources.github.concurrency, async (slug) => {
    const r = repos.get(slug);
    try {
      if (!r.listing.licenceFiles.some((f) => f.licence)) throw new Error("no licence text (LICENSE, COPYING) at the repository root to ship with the skill");
      const files = [];
      for (const f of r.listing.licenceFiles) {
        if (f.size > sources.maxLicenceBytes) throw new Error(`${f.path} has ${f.size} bytes (maxLicenceBytes ${sources.maxLicenceBytes})`);
        const buf = await readBlob(gh, r.info, r.listing.commit, f);
        const { fails } = scanText(normalise(buf.toString("utf8")), scanOpts);
        if (fails.length) throw new Error(`${f.path}: ${fails.map((x) => x.rule).join("; ")}`);
        files.push({ ...f, buf });
      }
      return [slug, { files }];
    } catch (err) {
      return [slug, { error: message(err) }];
    }
  }));
  for (const c of stagedRanked) {
    const l = licenceTexts.get(c.repo);
    if (l.error) [c.status, c.reason] = ["refused-licence-file", l.error];
  }

  // 7. Duplicates against the department repos, the skills on this Mac, earlier selections and each other.
  const corpus = [];
  if (sources.corpus.targetRepos) {
    const git = gitRunner({ tokenFile: sources.github.tokenFile, askpass: config.git.askpass });
    for (const repo of Object.values(config.targets)) {
      const dir = join(work, "corpus", repo);
      await git(["clone", "--quiet", "--depth", "1", `https://github.com/${config.owner}/${repo}.git`, dir]);
      corpus.push(...skillsInDir(dir, repo));
    }
  }
  for (const d of sources.corpus.localDirs) {
    if (!existsSync(expandHome(d))) die(`corpus directory not found: ${d} (fix corpus.localDirs in sources.json)`);
    corpus.push(...skillsInDir(expandHome(d), d));
  }
  // Earlier selections that are closed or still on their way count as existing skills; one free to be selected again
  // is left out, or it would be the duplicate of itself (or block a newer version of its file).
  for (const s of known.keys.values()) {
    const l = s.lastSelected;
    if (l && (s.closed || s.inFlight)) {
      corpus.push({ name: l.name, description: l.description ?? "", blob: l.blob, where: `selected ${l.date} ${l.repo}/${l.path}`, kind: "selected" });
    }
  }
  const unique = stagedRanked.filter((c) => c.status === "staged");
  const dup = findDuplicates(unique.map((c) => ({ key: c.key, name: c.slug, description: c.description, blob: c.blob, where: `${c.repo}/${c.path}` })),
    corpus, sources.dedup);
  for (const c of unique) {
    const d = dup.get(c.key);
    c.similar = d.similar;
    if (d.duplicate) [c.status, c.reason] = ["refused-duplicate", d.duplicate];
  }

  // 8. PROVENANCE text before the caps: a skill whose text cannot be written is refused, the run does not stop half way.
  for (const c of stagedRanked.filter((x) => x.status === "staged")) {
    try {
      c.provenance = upstreamSection(c, repos.get(c.repo).info, licenceTexts.get(c.repo).files, sources.dedup, date);
    } catch (err) {
      [c.status, c.reason] = ["refused-provenance", message(err)];
    }
  }

  // 9. Caps. Never more than the factory may still release today (its published.jsonl), minus the skills selected
  // before that are still on their way to it, whatever day they were selected; nothing while the pause file is there,
  // since the factory would only defer the selection again after spending AI turns on it.
  const paused = existsSync(expandHome(config.pauseFile));
  const room = paused ? 0 : Math.max(0, config.maxNewSkillsPerDay - publishedOn(expandHome(config.stateFile), date) - inFlight);
  const limit = Math.min(sources.select.maxPerRun, room);
  const chosen = pickCapped(stagedRanked.filter((c) => c.status === "staged"), { ...sources.select, maxPerRun: limit });
  const results = [];
  for (const c of stagedRanked.filter((x) => x.status === "staged")) {
    if (!chosen.has(c)) {
      c.status = "deferred-cap";
      continue;
    }
    const info = repos.get(c.repo).info;
    const dir = join(out, c.target ?? "unrouted", "skills", config.autoGroup, c.slug);
    cpSync(c.stagedDir, dir, { recursive: true });
    for (const f of licenceTexts.get(c.repo).files) writeFileSync(join(dir, f.path), f.buf);
    appendFileSync(join(dir, "PROVENANCE.md"), c.provenance);
    c.status = "selected";
    results.push({ ...c.layer3, status: "staged", dir: relative(resolve(out), dir).replace(/\\/g, "/"),
      upstream: { repo: info.fullName, path: c.path, commit: c.commit, blob: c.blob, licence: info.licence, selectRun }, similar: c.similar });
  }
  writeFileSync(join(out, "report.json"), `${JSON.stringify({ date, drafts: "select-skills", results }, null, 2)}\n`);

  const funnel = {};
  for (const c of candidates) funnel[c.status] = (funnel[c.status] ?? 0) + 1;
  writeFileSync(join(out, "select-report.json"), `${JSON.stringify({
    date, record, drive, library: { records: records.length, buckets, duplicateIds },
    state: { unreadableLines: state.unreadable, ignoredLines: known.ignored, candidates: known.keys.size,
      closed: [...known.keys.values()].filter((s) => s.closed).length, inFlight, retried: candidates.filter((c) => c.retry).length },
    corpus: corpus.length, paused, room, limit, funnel,
    repos: repoRows.map(({ info, ...r }) => ({ ...r, licence: info?.licence ?? null, pushedAt: info?.pushedAt ?? null })),
    candidates: candidates.map(({ text, stagedDir, layer3, ...c }) => c),
  }, null, 2)}\n`);

  if (record) {
    appendLines(stateFile, stagedRanked.filter((c) => c.status === "selected").map((c) => ({
      kind: "candidate", date, run: selectRun, status: "selected", repo: c.repo, path: c.path, blob: c.blob, commit: c.commit, name: c.slug,
      description: c.description.slice(0, 300), target: c.target ?? null, licence: c.licence, videoIds: c.videoIds,
    })));
  }

  console.log(`library: ${records.length} records (repo ${buckets.repo}, long ${buckets.long}, short ${buckets.short})`
    + `${drive ? ` from Drive "${drive.name}" modified ${drive.modifiedTime}` : ` from ${libraryFile}`}`);
  for (const r of repoRows) console.log(`repo ${r.status.padEnd(7)} ${r.slug}${r.reason ? `: ${r.reason}` : ""}${r.skills !== undefined ? ` (${r.skills} SKILL.md)` : ""}`);
  console.log(`candidates: ${candidates.length} SKILL.md; ${Object.entries(funnel).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  const badLines = state.unreadable + known.ignored;
  if (paused) console.log(`paused: ${config.pauseFile} exists, nothing selected`);
  console.log(`corpus: ${corpus.length} existing skills; ${inFlight} selected before still on their way to the factory; daily room ${room}, `
    + `run limit ${limit}${badLines ? `; ${badLines} state lines unreadable or unknown` : ""}`);
  for (const c of stagedRanked.filter((x) => x.status === "selected")) {
    console.log(`selected ${c.slug} -> ${c.target ?? "unrouted"} (${c.repo}/${c.path})${c.retry ? ` again, last time: ${c.retryReason}` : ""}`);
  }
  console.log(record ? `recorded ${results.length} in ${sources.stateFile}` : "dry run: state not recorded (add --record)");
} catch (err) {
  die(message(err));
}
