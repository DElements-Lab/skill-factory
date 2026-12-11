#!/usr/bin/env node
// Loop A, first step: pick existing SKILL.md files from the GitHub repositories the Facebook library links (and the
// other Drive sources of `repoSources` name), by script only. Reads them live from Drive; keeps repositories with an
// allowed licence that are still maintained; lists
// their standalone SKILL.md files; runs them through import-manual (layers 1 and 3); drops duplicates of skills that
// already exist; stages at most the configured number per department for factory.mjs (layers 4-6). Nothing is pushed.
// Usage: node bin/select-skills.mjs --out <new-or-empty-dir> [--record] [--library <file>] [--sources <json>] [--config <json>]
//   --record   remember the selected candidates in the state file (default: dry run). factory.mjs --publish adds what it
//              decided; a candidate released or refused is never selected again, one deferred or failed is selected first
//   --library  read the library from a local file instead of Drive (tests, offline checks)
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { normalise, parseSkill } from "../lib/skillfile.mjs";
import { loadRejected, loadRules, scanText } from "../lib/checks.mjs";
import { reposByVideo } from "../lib/links.mjs";
import { githubClient, licenceGate, mapLimit, readBlob, repoInfo, skillFiles } from "../lib/upstream.mjs";
import { findDuplicates } from "../lib/dedup.mjs";
import { layer1c, loadVocab } from "../lib/graph.mjs";
import { expandHome } from "../lib/publish.mjs";
import { appendLines, candidateStates, isFileKey, readState, stateKey } from "../lib/state.mjs";
import { duplicateSection, plainCode } from "../lib/provenance.mjs";
import { buildCorpus, dailyRoom, importInGroups, loadFactoryConfig, loadLibraryOrNone, loadReadToken, loadRepoSources, loadSources } from "../lib/sources.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const die = (msg, code = 1) => {
  console.error(`ERROR ${msg}`);
  process.exit(code);
};
const option = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const message = (err, max = 200) => String(err?.message ?? err).replace(/\s+/g, " ").slice(0, max);
// Text written into PROVENANCE.md (installed next to the skill) keeps plain name and path characters only. Free text
// (names and places of similar skills) is cleaned and cut (plainCode); identifiers checked earlier (owner/repo, tree
// path, SHA, SPDX id, date, URL built from them) are written whole, since a cut pin points at the wrong file.
const ident = (s) => {
  if (!/^[\w.@+:/-]{1,1024}$/.test(String(s))) throw new Error(`not a plain identifier: ${plainCode(s)}`);
  return `\`${s}\``;
};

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
  // The licence text is not quoted here: the files themselves sit next to the skill, checked like skill text.
  const shipped = licenceFiles.map((f) => `${ident(f.path)} blob ${ident(f.sha)}`).join("; ");
  return `
## Upstream (select-skills, run ${date})
- Repository: ${ident(`https://github.com/${info.fullName}`)}; licence ${ident(info.licence)}; last push ${ident(String(info.pushedAt).slice(0, 10))}; ${info.stars} stars
- File: ${ident(c.path)} at commit ${ident(c.commit)}, blob ${ident(c.blob)}
- Pinned URL: ${ident(`https://github.com/${info.fullName}/blob/${c.commit}/${c.path}`)}
- Licence files shipped with the skill, from the repository root at that commit: ${shipped}
- Library videos linking the repository: ${c.videoIds.join(", ") || "none"}
- Other sources naming the repository: ${c.mentions.join(", ") || "none"}
${duplicateSection(c.similar, dedup.duplicateAt)}`;
}

const out = option("--out");
if (!out || out.startsWith("--")) die("usage: select-skills.mjs --out <dir> [--record] [--library <file>] [--sources <file>] [--config <file>]", 2);
if (existsSync(out) && readdirSync(out).length) die(`output directory is not empty: ${out}`, 2);
const configPath = resolve(option("--config") ?? join(ROOT, "config/factory.json"));
let config;
let sources;
try {
  config = loadFactoryConfig(configPath);
  sources = loadSources(resolve(option("--sources") ?? join(ROOT, "config/sources.json")));
} catch (err) {
  die(message(err));
}
const record = process.argv.includes("--record");
const libraryFile = option("--library");
const now = Date.now();
const date = new Date(now).toISOString().slice(0, 10);
const selectRun = new Date(now).toISOString().replace(/[-:T.Z]/g, "").slice(0, 14); // lib/state.mjs SELECT_RUN_RE
const work = join(out, "work");
mkdirSync(out, { recursive: true });

try {
  // 1. The library, live.
  // A library Drive cannot give (unreadable, in the trash) leaves the run to the repo sources, with a warning.
  const { records, duplicateIds, buckets, drive, missing } = await loadLibraryOrNone(sources, libraryFile);
  if (missing) console.log(`WARNING library not used: ${missing}; repo sources only`);
  const videosOf = reposByVideo(records);
  // The read-only token, before the other sources: the Audit is a file of a private repository.
  const token = sources.github.tokenFile ? loadReadToken(sources.github.tokenFile, config.git.tokenFile ?? "") : null;
  // The other sources: a source that fails is reported, the library's repositories still make the run.
  const { mentions: mentionsOf, audit: auditOf, report: repoSources } = await loadRepoSources(sources, { token });
  // Earlier selections and what the factory made of them (lib/state.mjs).
  const stateFile = expandHome(sources.stateFile);
  const state = readState(stateFile);
  const known = candidateStates(state.lines, { ...sources.select, today: date });
  // Repositories holding a skill selected before and neither closed nor on its way (deferred, failed, lost).
  const retryRepos = new Set([...known.keys].filter(([k, s]) => isFileKey(k) && s.lastSelected && !s.closed && !s.inFlight)
    .map(([k]) => k.split("|")[0]));
  const videoCount = (slug) => videosOf.get(slug)?.length ?? 0;
  const mentionCount = (slug) => mentionsOf.get(slug)?.length ?? 0;
  const retries = (slug) => Number(retryRepos.has(slug.toLowerCase()));
  // The Audit orders every repository (SKILL-FACTORY.md §3.2.2): one it does not rank scores select.priority.unknown.
  // Its levels at select.priority.candidateAt or more are candidates as well (in mentionsOf, under its label).
  const neutral = sources.select.priority?.unknown ?? 0;
  const auditRank = (slug) => auditOf.get(slug.toLowerCase()) ?? null;
  const auditScore = (slug) => auditRank(slug)?.score ?? neutral;
  // At most select.maxRepos looked up on GitHub (about three API calls each): those with a skill to try again first,
  // so the cut cannot starve them, then the Audit's better levels, then linked by more videos, then named by more sources.
  const wanted = [...new Set([...videosOf.keys(), ...mentionsOf.keys()])]
    .sort((a, b) => retries(b) - retries(a) || auditScore(b) - auditScore(a) || videoCount(b) - videoCount(a)
      || mentionCount(b) - mentionCount(a) || a.localeCompare(b));
  const overCap = wanted.slice(sources.select.maxRepos);

  // 2. Layer 1 on the source repositories: rejected list, licence allowlist, archived, last push.
  const rejected = loadRejected(readFileSync(resolve(ROOT, config.rejectedFile), "utf8"), config.rejectedFile);
  const gh = githubClient({ ...sources.github, token });
  const repoRows = await mapLimit(wanted.slice(0, sources.select.maxRepos), sources.github.concurrency, async (slug) => {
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
  for (const slug of overCap) repoRows.push({ slug, status: "skipped", reason: `over select.maxRepos (${sources.select.maxRepos})` });
  for (const r of repoRows) Object.assign(r, { videos: videoCount(r.slug), mentions: mentionsOf.get(r.slug) ?? [], audit: auditRank(r.slug) });
  // A renamed repository can be linked under both names: list it once, with the videos and sources of both.
  const repos = new Map();
  for (const row of repoRows.filter((r) => r.status === "ok")) {
    const seen = repos.get(row.info.slug);
    const videoIds = videosOf.get(row.slug) ?? [];
    if (seen) {
      [seen.videoIds, seen.mentions] = [[...new Set([...seen.videoIds, ...videoIds])], [...new Set([...seen.mentions, ...row.mentions])]];
      if ((row.audit?.score ?? neutral) > (seen.audit?.score ?? neutral)) seen.audit = row.audit;
    } else repos.set(row.info.slug, { info: row.info, videoIds, mentions: row.mentions, audit: row.audit, row });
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

  const { inFlight, paused, room } = dailyRoom(config, known.keys, date);
  const ownKeys = [...known.keys].filter(([k]) => isFileKey(k)).map(([, s]) => s);
  const candidates = [];
  for (const [slug, r] of repos) {
    if (!r.listing) continue;
    for (const s of r.listing.skills) {
      const c = { key: stateKey(slug, s.path, s.sha), repo: slug, path: s.path, blob: s.sha, commit: r.listing.commit, licence: r.info.licence,
        videoIds: r.videoIds, mentions: r.mentions, audit: r.audit, similar: [], status: "listed" };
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
  // then the Audit's better levels, repositories more videos link, more other sources name, stars, the most recent
  // push; path keeps it deterministic.
  const rank = (a, b) => {
    const ia = repos.get(a.repo).info;
    const ib = repos.get(b.repo).info;
    return Number(Boolean(b.retry)) - Number(Boolean(a.retry)) || (b.audit?.score ?? neutral) - (a.audit?.score ?? neutral)
      || b.videoIds.length - a.videoIds.length || b.mentions.length - a.mentions.length
      || ib.stars - ia.stars || String(ib.pushedAt).localeCompare(String(ia.pushedAt))
      || a.repo.localeCompare(b.repo) || a.path.localeCompare(b.path);
  };
  const ranked = candidates.filter((c) => c.status === "fetched").sort(rank);

  // 5. Layers 1 and 3 by import-manual itself; same-name drafts go to separate runs, the duplicate check chooses.
  for (const c of ranked) c.label = `${c.repo}/${c.path}`;
  importInGroups(ranked, { work, configPath, origin: "manual-import" });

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

  // 7. Duplicates against the department repos, the skills in `corpus.localDirs`, earlier selections and each other.
  const corpus = await buildCorpus({ sources, config, work, keys: known.keys });
  const unique = stagedRanked.filter((c) => c.status === "staged");
  const dup = findDuplicates(unique.map((c) => ({ key: c.key, name: c.slug, description: c.description, blob: c.blob, where: `${c.repo}/${c.path}` })),
    corpus, sources.dedup);
  for (const c of unique) {
    const d = dup.get(c.key);
    c.similar = d.similar;
    if (d.duplicate) [c.status, c.reason] = ["refused-duplicate", d.duplicate];
  }
  // Layer 1c: the closest skills by structure (commands, tools, MCP, domains, step order), still without a model.
  const near = layer1c(unique.filter((c) => c.status === "staged").map((c) => ({ key: c.key, name: c.slug, description: c.description,
    text: c.text, where: `${c.repo}/${c.path}` })), corpus, sources.dedup, loadVocab());
  for (const [key, n] of near) {
    const c = unique.find((x) => x.key === key);
    c.neighbours = n.neighbours;
    if (n.duplicate) [c.status, c.reason] = ["refused-duplicate", n.duplicate];
  }

  // 8. PROVENANCE text before the caps: a skill whose text cannot be written is refused, the run does not stop half way.
  for (const c of stagedRanked.filter((x) => x.status === "staged")) {
    try {
      c.provenance = upstreamSection(c, repos.get(c.repo).info, licenceTexts.get(c.repo).files, sources.dedup, date);
    } catch (err) {
      [c.status, c.reason] = ["refused-provenance", message(err)];
    }
  }

  // 9. Caps: never more than the day's room (dailyRoom: what the factory may still release, minus what either source
  // has on its way to it; nothing while paused).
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
      upstream: { repo: info.fullName, path: c.path, commit: c.commit, blob: c.blob, licence: info.licence, selectRun }, similar: c.similar,
      neighbours: c.neighbours ?? [] });
  }
  writeFileSync(join(out, "report.json"), `${JSON.stringify({ date, drafts: "select-skills", results }, null, 2)}\n`);

  const funnel = {};
  for (const c of candidates) funnel[c.status] = (funnel[c.status] ?? 0) + 1;
  writeFileSync(join(out, "select-report.json"), `${JSON.stringify({
    date, record, drive, library: { records: records.length, buckets, duplicateIds, missing }, repoSources,
    // candidates and closed: GitHub files only; inFlight: both sources, since that is what uses up the day's room.
    state: { unreadableLines: state.unreadable, ignoredLines: known.ignored, candidates: ownKeys.length,
      closed: ownKeys.filter((s) => s.closed).length, inFlight, retried: candidates.filter((c) => c.retry).length },
    corpus: corpus.length, paused, room, limit, funnel,
    repos: repoRows.map(({ info, ...r }) => ({ ...r, licence: info?.licence ?? null, pushedAt: info?.pushedAt ?? null })),
    candidates: candidates.map(({ text, stagedDir, layer3, ...c }) => c),
  }, null, 2)}\n`);

  if (record) {
    appendLines(stateFile, stagedRanked.filter((c) => c.status === "selected").map((c) => ({
      kind: "candidate", date, run: selectRun, status: "selected", repo: c.repo, path: c.path, blob: c.blob, commit: c.commit, name: c.slug,
      description: c.description.slice(0, 300), target: c.target ?? null, licence: c.licence, videoIds: c.videoIds, mentions: c.mentions,
    })));
  }

  console.log(`library: ${records.length} records (repo ${buckets.repo}, long ${buckets.long}, short ${buckets.short})`
    + `${drive ? ` from Drive "${drive.name}" modified ${drive.modifiedTime}` : missing ? " (not used)" : ` from ${libraryFile}`}`);
  const printable = (name) => String(name).replace(/[\u0000-\u001f\u007f-\u009f]/g, "?").slice(0, 200); // Drive names are anyone's text
  for (const s of repoSources) {
    const failed = s.files.filter((f) => f.error);
    const unknown = s.unknownLevels?.length ? `; levels select.priority does not list (scored ${neutral}): ${s.unknownLevels.map(printable).join(", ")}` : "";
    const line = `source ${s.label}${s.role ? ` (${s.role})` : ""}: ${s.repos} repositories${s.role ? ` ranked from ${s.lists} lists${s.candidates !== undefined ? `, ${s.candidates} of them candidates` : ""}` : ""}`
      + ` from ${s.files.length - failed.length} files${s.warning ? `; ${s.warning}` : ""}${unknown}`
      + `${s.truncated ? `; names more than ${sources.select.maxRepos} repositories, only the first ${sources.select.maxRepos} kept` : ""}`
      + `${failed.length ? `; not read: ${failed.map((f) => `${printable(f.name)} (${f.error})`).join(", ")}` : ""}${s.error ? `; failed: ${s.error}` : ""}`;
    // A source that could not be read or was cut goes to stderr as well: the run goes on without it.
    if (s.error || s.truncated || failed.length || unknown) console.error(`WARNING ${line}`);
    else console.log(line);
  }
  if (overCap.length) console.error(`WARNING repos over select.maxRepos (${sources.select.maxRepos}): ${overCap.length} not looked up`);
  for (const r of repoRows.filter((x) => x.status !== "skipped")) console.log(`repo ${r.status.padEnd(7)} ${r.slug}${r.reason ? `: ${r.reason}` : ""}${r.skills !== undefined ? ` (${r.skills} SKILL.md)` : ""}`);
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
  die(message(err, 600)); // an import-manual failure carries the last 400 characters of its output
}
