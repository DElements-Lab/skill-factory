// Upstream skill packs on GitHub, read through the REST API (repository, branch, tree: about three calls per
// repository) and raw file URLs pinned to the commit. Nothing is cloned or written to disk, and every file is checked
// against its git blob SHA, so the downloaded text is exactly the blob named in PROVENANCE.md (import-manual then
// normalises it and may drop lines; its own PROVENANCE section records that).
import { createHash } from "node:crypto";

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
export const SHA_RE = /^[0-9a-f]{40}$/;
// Tree paths end up in PROVENANCE.md, which is installed next to the skill: only plain path characters are accepted.
export const PATH_RE = /^(?!.*(^|\/)\.\.?(\/|$))[A-Za-z0-9._@+/-]{1,200}$/;
const SKILL_FILE_RE = /(^|\/)skill\.md$/i;
// Files shipped with a skill, from the repository root only: licence texts (LICENSE, LICENCE.md, LICENSE-MIT, COPYING,
// UNLICENSE) and the NOTICE files Apache-2.0 asks to keep. A dash part holds no dot, so license-checker.js is not one.
const SHIP_FILE_RE = /^(licen[cs]e|copying|unlicense|notice)(-[a-z0-9]+)*(\.(md|markdown|txt|rst))?$/i;
const LICENCE_TEXT_RE = /^(licen[cs]e|copying|unlicense)/i;
// Anything that may carry other terms, for the check on the folders above a skill: wider on purpose (COPYRIGHT,
// LICENSE.MIT, LICENSE_APACHE, COPYING.LESSER, LICENSE.html ...); a false match only refuses a skill.
const TERMS_FILE_RE = /^(licen[cs]es?|copying|copyright|unlicense|notice)([-._].*)?$/i;
const TERMS_DIR_RE = /^licen[cs]es$/i; // REUSE: LICENSES/MIT.txt holds the terms of the folder above it
const DAY_MS = 86_400_000;
const dirOf = (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** git's object id of a file: SHA-1 over "blob <size>\0" + content. */
export const gitBlobSha = (buf) => createHash("sha1").update(`blob ${buf.length}\0`).update(buf).digest("hex");

export function parseSlug(slug) {
  const [owner, repo, extra] = String(slug).split("/");
  if (extra !== undefined || !OWNER_RE.test(owner ?? "") || !REPO_RE.test(repo ?? "") || /^\.+$/.test(repo)) {
    throw new Error(`bad repository slug: ${String(slug).slice(0, 80)}`);
  }
  return { owner, repo };
}

const encodePath = (path) => path.split("/").map(encodeURIComponent).join("/");

/** Run fn over items with at most `limit` calls in flight; results keep the input order. */
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}

/**
 * @param {{ apiBase: string, rawBase: string, token?: string|null, timeoutMs: number, fetchFn?: typeof fetch }} p
 *   The token (read-only) only goes to apiBase, in a header; raw files of public repositories need none.
 */
export function githubClient({ apiBase, rawBase, token, timeoutMs, fetchFn = fetch }) {
  const get = async (url, headers, what) => {
    const res = await fetchFn(url, { headers: { "user-agent": "skill-factory", ...headers }, signal: AbortSignal.timeout(timeoutMs) });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`${what}: HTTP ${res.status}${res.headers.get("x-ratelimit-remaining") === "0" ? " (rate limit reached)" : ""}`);
    return res;
  };
  const apiHeaders = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", ...(token ? { authorization: `Bearer ${token}` } : {}) };
  return {
    /** Parsed JSON of an API path, null on 404. */
    api: async (path) => {
      const res = await get(`${apiBase}${path}`, apiHeaders, `GitHub ${path.split("?")[0]}`);
      return res && res.json();
    },
    /** Bytes of a file at a commit, null on 404. */
    raw: async (repoPath, commit, path) => {
      const res = await get(`${rawBase}/${repoPath}/${commit}/${encodePath(path)}`, {}, `raw ${repoPath}/${path}`.slice(0, 200));
      return res && Buffer.from(await res.arrayBuffer());
    },
  };
}

/** Repository facts layer 1 decides on. A renamed repository answers under its new name (`slug`). */
export async function repoInfo(gh, slug) {
  const { owner, repo } = parseSlug(slug);
  const r = await gh.api(`/repos/${owner}/${repo}`);
  if (!r) return { slug: slug.toLowerCase(), missing: true };
  parseSlug(r.full_name); // the canonical name is written into PROVENANCE.md and URLs: same rules as a link
  return {
    slug: String(r.full_name).toLowerCase(), fullName: r.full_name, private: r.private === true, archived: r.archived === true,
    disabled: r.disabled === true, pushedAt: r.pushed_at ?? null, licence: r.license?.spdx_id ?? null, defaultBranch: r.default_branch,
    stars: Number(r.stargazers_count) || 0,
    // A fork of a rejected repository carries the same code: layer 1 checks the parent and the root too.
    forkOf: [r.parent?.full_name, r.source?.full_name].filter((n) => typeof n === "string").map((n) => n.toLowerCase()),
  };
}

/**
 * Layer 1 gate on the source repository. A missing licence, NOASSERTION or anything off the allowlist is refused:
 * without a licence the factory has no right to copy the file.
 * @returns {string|null} why the repository is refused, or null
 */
export function licenceGate(info, { licences, maxIdleDays, now }) {
  if (info.missing) return "repository not found";
  if (info.private) return "private repository";
  if (info.archived || info.disabled) return "repository archived";
  if (!licences.includes(info.licence)) return `licence ${info.licence ?? "none"} not on the allowlist`;
  const idleDays = (now - Date.parse(info.pushedAt)) / DAY_MS;
  if (!(idleDays <= maxIdleDays)) return `no push for ${Number.isFinite(idleDays) ? Math.floor(idleDays) : "unknown"} days`;
  return null;
}

/**
 * SKILL.md files on the default branch. A skill is "standalone" when its folder holds nothing but SKILL.md and files
 * named in `ignore` (README, LICENSE): importing SKILL.md alone from a folder with scripts or references would stage a
 * broken skill. A submodule in the folder counts as another file. `ownLicence` marks a skill whose folder, or any folder
 * above it, holds a licence, copyright or NOTICE file (or a LICENSES folder) other than a copy of one at the root:
 * other terms may then apply. `licenceFiles` are the plain licence and NOTICE files at the repository root (mode 100644;
 * a symlink's blob is not the text), which travel with every skill taken; `licence: true` marks a licence text.
 * @returns {Promise<{ commit: string, licenceFiles: { path: string, sha: string, size: number, licence: boolean }[],
 *   skills: { path: string, sha: string, size: number, standalone: boolean, otherFiles: number, plainPath: boolean,
 *   ownLicence: boolean }[] }>}
 */
export async function skillFiles(gh, info, { ignore }) {
  const branch = await gh.api(`/repos/${info.fullName}/branches/${encodeURIComponent(info.defaultBranch)}`);
  const commit = branch?.commit?.sha;
  const treeSha = branch?.commit?.commit?.tree?.sha;
  if (!SHA_RE.test(commit ?? "") || !SHA_RE.test(treeSha ?? "")) throw new Error(`no commit for branch ${info.defaultBranch}`);
  const tree = await gh.api(`/repos/${info.fullName}/git/trees/${treeSha}?recursive=1`);
  if (!tree || !Array.isArray(tree.tree)) throw new Error("tree not readable");
  if (tree.truncated) throw new Error("tree too large for one API call (truncated)");
  const ignored = new Set(ignore.map((n) => n.toLowerCase()));
  const entries = tree.tree.filter((e) => (e.type === "blob" || e.type === "commit") && typeof e.path === "string" && SHA_RE.test(e.sha ?? ""));
  const blobs = entries.filter((e) => e.type === "blob");
  // Files (and submodules) under each folder, counted once per ancestor, ignoring README/LICENSE-like names.
  const counts = new Map();
  for (const e of entries) {
    if (e.type === "blob" && ignored.has(e.path.split("/").at(-1).toLowerCase())) continue;
    const parts = e.path.split("/");
    for (let depth = 0; depth < parts.length; depth++) {
      const dir = parts.slice(0, depth).join("/");
      counts.set(dir, (counts.get(dir) ?? 0) + 1);
    }
  }
  const licences = new Map(); // folder -> files that may set its terms
  for (const b of blobs) {
    const dir = dirOf(b.path);
    const home = TERMS_FILE_RE.test(b.path.split("/").at(-1)) ? dir : TERMS_DIR_RE.test(dir.split("/").at(-1)) ? dirOf(dir) : null;
    if (home === null) continue;
    if (!licences.has(home)) licences.set(home, []);
    licences.get(home).push(b);
  }
  const atRoot = licences.get("") ?? [];
  const rootShas = new Set(atRoot.map((b) => b.sha));
  const ownLicence = (dir) => {
    for (let d = dir; d; d = dirOf(d)) if ((licences.get(d) ?? []).some((b) => !rootShas.has(b.sha))) return true;
    return false;
  };
  const skills = blobs.filter((b) => SKILL_FILE_RE.test(b.path)).map((b) => {
    const dir = dirOf(b.path);
    const otherFiles = (counts.get(dir) ?? 1) - 1;
    // Mode 100644 only: a symlink (120000) or executable named SKILL.md is not a plain skill file.
    return { path: b.path, sha: b.sha, size: Number(b.size) || 0, standalone: b.mode === "100644" && otherFiles === 0, otherFiles,
      plainPath: PATH_RE.test(b.path), ownLicence: ownLicence(dir) };
  });
  const licenceFiles = atRoot.filter((b) => !b.path.includes("/") && b.mode === "100644" && SHIP_FILE_RE.test(b.path))
    .map((b) => ({ path: b.path, sha: b.sha, size: Number(b.size) || 0, licence: LICENCE_TEXT_RE.test(b.path) }))
    .sort((a, b) => a.path.localeCompare(b.path));
  return { commit, licenceFiles, skills };
}

/** A file pinned to the commit, verified against the blob SHA the tree gave. */
export async function readBlob(gh, info, commit, entry) {
  const buf = await gh.raw(info.fullName, commit, entry.path);
  if (!buf) throw new Error(`file not found at ${commit.slice(0, 12)}: ${entry.path}`);
  if (gitBlobSha(buf) !== entry.sha) throw new Error(`content of ${entry.path} does not match its git blob SHA`);
  return buf;
}
