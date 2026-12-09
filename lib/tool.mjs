// Loop T (SKILL-FACTORY.md §3.5, T1): a tool is a self-contained program that reaches the Macs through the department
// repos' programs path, <platform>/programs/auto-<name>/, which skills-sync copies as it is (nothing is installed), plus a
// companion skill, named like the tool, that teaches the agent to call it. A tool is staged in this repository as
//   tools/auto-<name>/program/   the folder shipped as it is, TOOL.json included
//   tools/auto-<name>/skill/     the companion skill (SKILL.md)
// sf_tool_ci (.harness/sf_tool_ci.yaml, bin/tool-ci.mjs) checks it without running it (layers 1 and 3), runs its tests and
// its sample case with the network cut, has the reviewer model read it next to its three closest tools (layer 4), and
// releases it only when a person runs it with mode=publish.
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { descriptionScorer } from "./dedup.mjs";
import { ensureAssignment, expandHome, nextTag, pushRelease, run, slugsIn } from "./publish.mjs";
import { parseFunction, parseReview, vocabLines } from "./review.mjs";
import { parseSkill } from "./skillfile.mjs";
import { parseSlug, SHA_RE } from "./upstream.mjs";

export const MANIFEST = "TOOL.json";
export const TOOL_NAME_RE = /^auto-[a-z0-9][a-z0-9-]{1,58}$/;
export const SEMVER_RE = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
export const RUNTIMES = { node: /\.(mjs|cjs|js)$/, bash: /\.sh$/ };
export const LIMITS = { maxFiles: 100, maxFileBytes: 262144, maxTotalBytes: 1048576, timeoutSeconds: 120 };
const KEYS = ["name", "version", "entry", "runtime", "files", "licence", "derived_from", "issue", "skill", "tests", "sample"];
const SEGMENT_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
export const NOTICE_RE = /^(LICEN[CS]E|COPYING|NOTICE)([.-][A-Za-z0-9]+)?$/i;
const MAX_OUTPUT = 1024 * 1024;
const RESERVED_TOP = new Set(["skills", "agents", "tools"]);

/**
 * Bash forms that work only with GNU tools: macOS ships the BSD ones (SKILL-FACTORY.md §3.5). Matched on lines that are
 * not comments; a false alarm costs a rewrite, a miss costs a tool that fails on every Mac.
 */
export const GNU_ONLY = [
  [/\bsed\b[^|;&\n]*\s(-[a-zA-Z]*i\b|--in-place)/, "sed -i (write to a temp file, then mv)"],
  [/\bdate\b[^|;&\n]*\s(-d\b|--date\b)/, "date -d"],
  [/\bgrep\b[^|;&\n]*\s(-[a-zA-Z]*P\b|--perl-regexp)/, "grep -P"],
  [/\bstat\b[^|;&\n]*\s(-c\b|--format\b)/, "stat -c"],
  [/\bxargs\b[^|;&\n]*\s(-[a-zA-Z]*r\b|--no-run-if-empty)/, "xargs -r"],
  [/\bfind\b[^|;&\n]*\s-printf\b/, "find -printf"],
  [/\bbase64\b[^|;&\n]*\s(-w\b|--wrap)/, "base64 -w"],
];

export const SPECIFIER_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)(["'])([^"'\n]+)\1/gm;
const BUILTINS = new Set(builtinModules);

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const utf8 = new TextDecoder("utf-8", { fatal: true });
const isText = (buf) => {
  if (buf.includes(0)) return false;
  try {
    utf8.decode(buf);
    return true;
  } catch {
    return false;
  }
};
const safePath = (p) => typeof p === "string" && p.length <= 200 && p.split("/").every((s) => SEGMENT_RE.test(s));

/** Semver order of two X.Y.Z strings: negative, zero or positive. */
export function compareVersions(a, b) {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/** Every file under dir as a "/"-separated relative path; a symlink or anything not a file or folder is an error. */
function walk(dir, errors, label, prefix = "") {
  const files = [];
  for (const d of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${d.name}` : d.name;
    const st = lstatSync(join(dir, rel));
    if (st.isSymbolicLink()) errors.push(`${label}/${rel}: a symlink`);
    else if (st.isDirectory()) files.push(...walk(dir, errors, label, rel));
    else if (st.isFile()) files.push(rel);
    else errors.push(`${label}/${rel}: not a file`);
  }
  return files;
}

/** Bare imports a Node file makes that are neither built in nor a listed file: the Macs install no packages. */
export function foreignImports(text, file, listed) {
  const out = [];
  for (const m of text.matchAll(SPECIFIER_RE)) {
    const spec = m[2];
    if (spec.startsWith("node:") || BUILTINS.has(spec)) continue;
    if (spec.startsWith("./") || spec.startsWith("../")) {
      const target = posix.normalize(posix.join(posix.dirname(file), spec));
      if (!listed.has(target)) out.push(`${file}: imports "${spec}", not a file in TOOL.json`);
    } else out.push(`${file}: imports "${spec.slice(0, 60)}", not a Node built-in (dependencies are vendored as listed files)`);
  }
  return out;
}

/** GNU-only forms in a bash file, one message per form. */
export function gnuOnly(text, file) {
  const lines = text.split("\n").filter((l) => !/^\s*#/.test(l));
  return GNU_ONLY.filter(([re]) => lines.some((l) => re.test(l))).map(([, what]) => `${file}: ${what} works only with GNU tools`);
}

/** TOOL.json's own rules, before any file is read. */
export function checkManifest(m, { licences }) {
  const errors = [];
  if (!m || typeof m !== "object" || Array.isArray(m)) return ["TOOL.json is not an object"];
  for (const k of Object.keys(m)) if (!KEYS.includes(k)) errors.push(`TOOL.json: unknown key "${k.slice(0, 40)}"`);
  if (!TOOL_NAME_RE.test(m.name ?? "")) errors.push(`name: auto-<lowercase name>, got ${JSON.stringify(m.name)?.slice(0, 60)}`);
  if (!SEMVER_RE.test(m.version ?? "")) errors.push(`version: X.Y.Z, got ${JSON.stringify(m.version)?.slice(0, 30)}`);
  if (!Object.hasOwn(RUNTIMES, m.runtime ?? "")) errors.push(`runtime: ${Object.keys(RUNTIMES).join(" or ")}`);
  const files = m.files && typeof m.files === "object" && !Array.isArray(m.files) ? m.files : null;
  if (!files) errors.push("files: an object of path to sha256");
  const listed = new Set(files ? Object.keys(files) : []);
  if (listed.size > LIMITS.maxFiles) errors.push(`files: more than ${LIMITS.maxFiles}`);
  for (const [p, h] of Object.entries(files ?? {})) {
    if (!safePath(p) || p === MANIFEST) errors.push(`files: bad path ${JSON.stringify(p).slice(0, 80)}`);
    if (!SHA256_RE.test(h)) errors.push(`files: ${p.slice(0, 80)} has no sha256`);
  }
  const ext = RUNTIMES[m.runtime];
  if (!listed.has(m.entry) || (ext && !ext.test(m.entry))) errors.push(`entry: a listed ${m.runtime ?? ""} file`);
  // Layer 1: the tool's own licence, and the upstream notice kept when it comes from someone else's code.
  if (!licences.includes(m.licence)) errors.push(`licence: one of ${licences.join(", ")}, got ${JSON.stringify(m.licence)?.slice(0, 40)}`);
  if (m.derived_from !== null) {
    const d = m.derived_from;
    let ok = d && typeof d === "object" && SHA_RE.test(d.commit ?? "") && Object.keys(d).every((k) => k === "repo" || k === "commit");
    try {
      if (ok) parseSlug(d.repo);
    } catch {
      ok = false;
    }
    if (!ok) errors.push('derived_from: null, or { "repo": "owner/name", "commit": "<40 hex>" }');
    else if (![...listed].some((p) => NOTICE_RE.test(posix.basename(p)))) errors.push("derived_from: the upstream LICENSE or NOTICE must be a listed file");
  }
  // Where the tool comes from, for its card in the graph: the upstream repo, or the "Tool mới" issue it answers.
  if (m.issue !== undefined && !(Number.isInteger(m.issue) && m.issue > 0)) errors.push("issue: the request's issue number");
  if (m.derived_from === null && m.issue === undefined) errors.push("derived_from or issue: where the tool comes from");
  if (m.skill !== m.name) errors.push(`skill: the companion skill is named like the tool (${m.name})`);
  const tests = Array.isArray(m.tests) ? m.tests : [];
  if (!tests.length || tests.some((t) => !listed.has(t) || (ext && !ext.test(t)))) errors.push(`tests: one or more listed ${m.runtime ?? ""} files`);
  const s = m.sample;
  const argsOk = Array.isArray(s?.args) && s.args.length <= 20 && s.args.every((a) => typeof a === "string" && a.length <= 200 && !/[\0\n]/.test(a));
  if (!s || typeof s !== "object" || !argsOk || !listed.has(s.expect) || (s.stdin !== undefined && !listed.has(s.stdin))
    || Object.keys(s).some((k) => !["args", "stdin", "expect"].includes(k))) {
    errors.push('sample: { "args": [strings], "stdin"?: listed file, "expect": listed file of the exact output }');
  }
  return errors;
}

/**
 * Layers 1 and 3 of a staged tool (tools/auto-<name>/), without running any of it.
 * @returns {{ manifest: object|null, manifestSha256: string|null, errors: string[], bytes: number }}
 */
export function checkTool(dir, { licences, limits = LIMITS }) {
  const errors = [];
  const program = join(dir, "program");
  const manifestFile = join(program, MANIFEST);
  if (!existsSync(manifestFile)) return { manifest: null, manifestSha256: null, errors: ["program/TOOL.json: missing"], bytes: 0 };
  const raw = readFileSync(manifestFile);
  let manifest;
  try {
    manifest = JSON.parse(raw.toString("utf8"));
  } catch {
    return { manifest: null, manifestSha256: null, errors: ["program/TOOL.json: not JSON"], bytes: 0 };
  }
  errors.push(...checkManifest(manifest, { licences }));
  const listed = new Set(Object.keys(manifest.files && typeof manifest.files === "object" ? manifest.files : {}));
  let bytes = raw.length;
  // Layer 3: exactly the listed files, each a text file under the size limits with the recorded sha256.
  for (const rel of walk(program, errors, "program")) {
    if (rel !== MANIFEST && !listed.has(rel)) errors.push(`program/${rel}: not listed in TOOL.json`);
  }
  for (const rel of listed) {
    if (!safePath(rel)) continue;
    const file = join(program, rel);
    if (!existsSync(file) || !lstatSync(file).isFile()) {
      errors.push(`program/${rel}: listed but missing`);
      continue;
    }
    const buf = readFileSync(file);
    bytes += buf.length;
    if (buf.length > limits.maxFileBytes) errors.push(`program/${rel}: over ${limits.maxFileBytes} bytes`);
    if (sha256(buf) !== manifest.files[rel]) errors.push(`program/${rel}: sha256 differs from TOOL.json`);
    if (!isText(buf)) {
      errors.push(`program/${rel}: not UTF-8 text (no binary files)`);
      continue;
    }
    const text = buf.toString("utf8").replace(/\r\n?/g, "\n");
    if (RUNTIMES.node.test(rel)) errors.push(...foreignImports(text, rel, listed));
    if (RUNTIMES.bash.test(rel)) errors.push(...gnuOnly(text, rel));
  }
  if (bytes > limits.maxTotalBytes) errors.push(`program: over ${limits.maxTotalBytes} bytes in all`);
  errors.push(...checkCompanion(join(dir, "skill"), manifest, limits));
  return { manifest, manifestSha256: sha256(raw), errors, bytes };
}

/** The companion skill: a valid SKILL.md named like the tool that names the file to run, text files only. */
function checkCompanion(dir, manifest, limits) {
  if (!existsSync(join(dir, "SKILL.md"))) return ["skill/SKILL.md: missing"];
  const errors = [];
  let bytes = 0;
  for (const rel of walk(dir, errors, "skill")) {
    const buf = readFileSync(join(dir, rel));
    bytes += buf.length;
    if (!isText(buf)) errors.push(`skill/${rel}: not UTF-8 text`);
  }
  if (bytes > limits.maxFileBytes) errors.push(`skill: over ${limits.maxFileBytes} bytes`);
  const parsed = parseSkill(readFileSync(join(dir, "SKILL.md"), "utf8").replace(/\r\n?/g, "\n"));
  if (!parsed.ok || parsed.errors.length) errors.push(`skill/SKILL.md: frontmatter ${parsed.errors.join("; ") || "missing"}`);
  else {
    if (parsed.fields.name !== manifest.skill) errors.push(`skill/SKILL.md: name is not ${manifest.skill}`);
    if (!parsed.fields.description) errors.push("skill/SKILL.md: no description");
    if (typeof manifest.entry === "string" && !parsed.body.includes(`${manifest.name}/${manifest.entry}`)) {
      errors.push(`skill/SKILL.md: never names ${manifest.name}/${manifest.entry}, so the agent cannot find the program`);
    }
  }
  return errors;
}

/**
 * The command prefix that runs a tool's code. `asUser`: as that account with an empty environment (setpriv; the CI step
 * runs as root and the tool must not read the step's files or environment); `noNet`: inside a network namespace with no
 * interface up. A namespace needs either CAP_SYS_ADMIN (`unshare -n`, entered as root before dropping the account) or
 * user namespaces (`unshare -rn`, entered after): both are probed. When noNet is asked and neither works, prefix is null
 * and nothing may run.
 * @returns {{ prefix: string[]|null, isolated: boolean, note: string }}
 */
export function sandboxPrefix({ asUser, home, noNet }, probe = defaultProbe) {
  const drop = asUser ? ["setpriv", `--reuid=${asUser}`, `--regid=${asUser}`, "--init-groups", "--no-new-privs",
    "env", "-i", `PATH=${process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin"}`, `HOME=${home}`, "LANG=C.UTF-8"] : [];
  if (!noNet) return { prefix: drop, isolated: false, note: "network not cut (--no-net not given)" };
  const asRoot = ["unshare", "-n", ...drop];
  if (probe([...asRoot, "true"])) return { prefix: asRoot, isolated: true, note: "network cut: unshare -n" };
  const asUserNs = [...drop, "unshare", "-rn"];
  if (probe([...asUserNs, "true"])) return { prefix: asUserNs, isolated: true, note: "network cut: unshare -rn" };
  return { prefix: null, isolated: false, note: "cannot cut the network here: unshare -n and unshare -rn were both refused" };
}

function defaultProbe(argv) {
  return spawnSync(argv[0], argv.slice(1), { stdio: "ignore", timeout: 10000 }).status === 0;
}

/** Runs argv with the prefix; stdout capped, the stderr tail kept, killed at the time limit. */
export function runIn(prefix, argv, { cwd, stdin, timeoutSeconds = LIMITS.timeoutSeconds }) {
  const full = [...prefix, ...argv];
  // Never the factory's own environment: a token, or NODE_TEST_CONTEXT from a test run around this one (which makes a nested
  // node --test exit 0 on a failure). The sandbox prefix resets it again with env -i.
  const env = { LANG: "C.UTF-8" };
  for (const k of ["PATH", "HOME", "TEMP", "TMP", "SystemRoot"]) if (process.env[k] !== undefined) env[k] = process.env[k];
  return new Promise((resolvePromise) => {
    const child = spawn(full[0], full.slice(1), { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    const out = [];
    let outBytes = 0;
    let err = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutSeconds * 1000);
    child.stdout.on("data", (b) => {
      if (outBytes < MAX_OUTPUT) out.push(b);
      outBytes += b.length;
    });
    child.stderr.on("data", (b) => {
      err = (err + b.toString("utf8")).slice(-2000);
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      resolvePromise({ code: null, stdout: "", stderr: String(e.message), timedOut });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolvePromise({ code, stdout: Buffer.concat(out).toString("utf8"), stderr: err, timedOut, truncated: outBytes > MAX_OUTPUT });
    });
    child.stdin.on("error", () => {}); // a program that never reads its input closes the pipe early
    child.stdin.end(stdin ?? "");
  });
}

const interpreter = (runtime) => (runtime === "node" ? process.execPath : "bash");

/** The tool's tests (node --test, or bash per file), then its sample case, whose output must match `expect` exactly. */
export async function runTool(dir, manifest, prefix, opts = {}) {
  const program = join(dir, "program");
  const tail = (r) => `exit ${r.timedOut ? "timeout" : r.code}: ${r.stderr.trim().split("\n").slice(-5).join(" | ").slice(0, 600)}`;
  const tests = [];
  const sets = manifest.runtime === "node" ? [["--test", ...manifest.tests]] : manifest.tests.map((t) => [t]);
  for (const args of sets) {
    const r = await runIn(prefix, [interpreter(manifest.runtime), ...args], { cwd: program, ...opts });
    tests.push({ run: args.join(" "), ok: r.code === 0 && !r.timedOut, ...(r.code === 0 && !r.timedOut ? {} : { error: tail(r) }) });
  }
  const s = manifest.sample;
  const stdin = s.stdin === undefined ? "" : readFileSync(join(program, s.stdin));
  const r = await runIn(prefix, [interpreter(manifest.runtime), manifest.entry, ...s.args], { cwd: program, stdin, ...opts });
  const expected = readFileSync(join(program, s.expect), "utf8");
  const ok = r.code === 0 && !r.timedOut && !r.truncated && r.stdout === expected;
  const sample = { ok, ...(ok ? {} : { error: r.code === 0 && !r.timedOut ? `output differs from ${s.expect} (${r.stdout.length} vs ${expected.length} characters)` : tail(r) }) };
  return { tests, sample };
}

/**
 * Layer 6 for a tool: one commit to the target repo that replaces <platform>/programs/<name>/ whole (a tool keeps no data
 * in its folder) and the companion skill in skills/<group>/<name>/, then the repo's next release tag (the skills/v* line
 * the Macs follow). A version not above the one already in the repo is refused. With dryRun nothing is pushed.
 * @param {(args: string[], cwd?: string) => Promise<string>} git lib/publish.mjs gitRunner
 * @param {{ owner: string, repo: string, branch: string, platform: string, group: string, agent: string, tagPrefix: string,
 *   dir: string, manifest: object, validator: string, node: string, user: string, email: string, dryRun: boolean }} p
 */
export async function releaseTool(git, p) {
  const dir = mkdtempSync(join(tmpdir(), `skill-factory-tool-${p.repo}-`));
  try {
    return await releaseIn(dir, git, p);
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch (err) {
      console.error(`note: temp checkout ${dir} not removed (${err.code ?? "error"})`);
    }
  }
}

async function releaseIn(dir, git, p) {
  const { name, version } = p.manifest;
  if (!SEGMENT_RE.test(p.platform) || p.platform.startsWith(".") || RESERVED_TOP.has(p.platform)) throw new Error(`bad platform folder: ${p.platform.slice(0, 40)}`);
  await git(["clone", "--quiet", "--branch", p.branch, `https://github.com/${p.owner}/${p.repo}.git`, dir]);
  const platformDir = join(dir, p.platform);
  if (!existsSync(platformDir) || !lstatSync(platformDir).isDirectory()) throw new Error(`${p.repo} has no platform folder ${p.platform}/`);
  const programDest = join(platformDir, "programs", name);
  const skillDest = join(dir, "skills", p.group, name);
  let previous = null;
  if (existsSync(join(programDest, MANIFEST))) {
    previous = String(JSON.parse(readFileSync(join(programDest, MANIFEST), "utf8")).version ?? "");
    if (!SEMVER_RE.test(previous)) throw new Error(`${p.platform}/programs/${name}/TOOL.json in ${p.repo} has no X.Y.Z version`);
    if (compareVersions(version, previous) <= 0) throw new Error(`version ${version} is not above ${previous} in ${p.repo}`);
  }
  // skills-sync refuses two skills with one name in a repo: the companion may only replace its own earlier copy.
  if (slugsIn(dir).has(name) && !existsSync(join(skillDest, "SKILL.md"))) throw new Error(`a skill named ${name} already exists in ${p.repo}`);
  for (const [from, to] of [[join(p.dir, "program"), programDest], [join(p.dir, "skill"), skillDest]]) {
    rmSync(to, { recursive: true, force: true });
    mkdirSync(to, { recursive: true });
    cpSync(from, to, { recursive: true });
  }
  const assignments = join(dir, "assignments.conf");
  writeFileSync(assignments, ensureAssignment(existsSync(assignments) ? readFileSync(assignments, "utf8") : "", p.group, p.agent));
  await run(expandHome(p.node), [expandHome(p.validator), dir]);
  await git(["add", "-A"], dir);
  const stat = (await git(["diff", "--cached", "--stat"], dir)).trim();
  const tag = nextTag((await git(["tag", "-l", `${p.tagPrefix}*`], dir)).split("\n"), p.tagPrefix);
  const base = { repo: p.repo, tool: name, version, previous, path: `${p.platform}/programs/${name}`, skill: `skills/${p.group}/${name}`, stat };
  if (p.dryRun) return { ...base, tag, pushed: false };
  await git(["-c", `user.name=${p.user}`, "-c", `user.email=${p.email}`, "commit", "--quiet", "-m",
    `feat(programs): ${previous ? "update" : "add"} ${name} ${version} (skill-factory)`], dir);
  const tagError = await pushRelease(git, dir, p.branch, tag);
  return tagError ? { ...base, tag: null, pushed: true, tagError } : { ...base, tag, pushed: true };
}

// ---------- Layer 4 ----------

/** Characters of tool text one review turn takes; a bigger tool is refused rather than cut. */
export const REVIEW_MAX_CHARS = 400000;

const readText = (file) => readFileSync(file, "utf8").replace(/\r\n?/g, "\n");
const companionDescription = (dir) => {
  const file = join(dir, "skill", "SKILL.md");
  return existsSync(file) ? parseSkill(readText(file)).fields.description ?? "" : "";
};

/** Every file of a staged tool that passed layer 3 (so all text): TOOL.json, the program, the companion skill. */
export function toolFiles(dir, manifest) {
  const files = [{ name: `program/${MANIFEST}`, text: readText(join(dir, "program", MANIFEST)) }];
  for (const rel of Object.keys(manifest.files).sort()) files.push({ name: `program/${rel}`, text: readText(join(dir, "program", rel)) });
  for (const rel of walk(join(dir, "skill"), [], "skill").sort()) files.push({ name: `skill/${rel}`, text: readText(join(dir, "skill", rel)) });
  return files;
}

/**
 * The `top` other tools staged in toolsDir closest to `name` by name and companion-skill description (TF-IDF cosine,
 * lib/dedup.mjs), for the reviewer's duplicate rule. Staged tools only: what the target repos hold was released from here.
 * @returns {{ name: string, where: string, description: string, score: number }[]}
 */
export function toolNeighbours(toolsDir, name, top = 3) {
  const docs = (existsSync(toolsDir) ? readdirSync(toolsDir) : [])
    .filter((n) => TOOL_NAME_RE.test(n) && existsSync(join(toolsDir, n, "program", MANIFEST)))
    .sort()
    .map((n) => ({ name: n, where: `tools/${n}`, description: companionDescription(join(toolsDir, n)) }));
  const self = docs.find((d) => d.name === name) ?? { name, description: companionDescription(join(toolsDir, name)) };
  const score = descriptionScorer([...docs, self]);
  return docs.filter((d) => d.name !== name).map((d) => ({ ...d, score: score(self, d) }))
    .sort((a, b) => b.score - a.score).slice(0, top);
}

/**
 * The layer 4 prompt for one tool (prompts/tool-reviewer.md). As buildReviewPrompt (lib/review.mjs) does for skills, the
 * tool's files and its neighbours sit between tags with a per-run random name the tool's text cannot know.
 * @returns {{ prompt: string, tag: string }}
 */
export function buildToolReviewPrompt(template, { name, files, neighbours }, targets, departments = {}, vocab = null) {
  const tag = `tool-${randomBytes(6).toString("hex")}`;
  const untag = (s) => String(s).split(tag).join("[tag removed]");
  const line = (s, max) => untag(s).replace(/[\s<>`|]+/g, " ").trim().slice(0, max);
  const body = files.map((f) => `[file ${line(f.name, 200)}]\n${untag(f.text)}`).join("\n\n");
  const near = neighbours.length
    ? neighbours.map((x) => `- ${line(x.name, 80)} (${line(x.where, 160)}; score ${Number(x.score) || 0}): ${line(x.description, 300) || "no description"}`).join("\n")
    : "- none found";
  const needs = targets.map((t) => `- "${t}": ${line(departments[t] ?? "", 400) || "no description"}`).join("\n");
  const prompt = template
    .replaceAll("{{TAG}}", tag)
    .replaceAll("{{TARGETS}}", targets.map((t) => `"${t}"`).join(", "))
    .replace("{{DEPARTMENTS}}", () => needs)
    .replace("{{VOCAB}}", () => vocabLines(vocab))
    .replace("{{TOOL}}", () => `<${tag} name="${name}">\n${body}\n</${tag}>\n<${tag}-neighbours for="${name}">\n${near}\n</${tag}-neighbours>`);
  return { prompt, tag };
}

/**
 * Layer 4 for a tool: one reviewer turn, `turn(prompt)` resolving to the reply text. It passes only on a "pass" verdict,
 * not uncertain, that sends the tool to the target the person running sf_tool_ci chose; a missing, malformed or cut-off
 * verdict is a refusal (parseReview). With `vocab` the same turn gives the tool's card and how it relates to its
 * neighbours (parseFunction, K2): "duplicate" refuses it with the reason "duplicate-function: <name>".
 * @returns {Promise<{ pass: boolean, missing?: true, reviewerTarget: string|null, reasons: string[], neighbours: object[],
 *   card: object|null, near: object|null, dropped: string[] }>}
 */
export async function reviewTool({ dir, manifest, toolsDir, target, targets, departments, template, vocab = null }, turn) {
  const files = toolFiles(dir, manifest);
  const neighbours = toolNeighbours(toolsDir, manifest.name);
  const size = files.reduce((n, f) => n + f.text.length, 0);
  if (size > REVIEW_MAX_CHARS) {
    return { pass: false, reviewerTarget: null, reasons: [`too large for one review turn: ${size} characters, limit ${REVIEW_MAX_CHARS}`], neighbours,
      card: null, near: null, dropped: [] };
  }
  const { prompt } = buildToolReviewPrompt(template, { name: manifest.name, files, neighbours }, targets, departments, vocab);
  const reply = await turn(prompt);
  const v = parseReview(reply, [manifest.name], targets).get(manifest.name);
  const f = vocab ? parseFunction(reply, [{ name: manifest.name, known: neighbours.map((n) => n.name) }], vocab).get(manifest.name) : null;
  const duplicate = !v.missing && f?.near?.relation === "duplicate";
  const reasons = [
    ...(duplicate ? [`duplicate-function: ${f.near.with ?? "no name given"}`] : []),
    ...(v.pass && v.target !== target ? [`the reviewer routes it to ${v.target ?? "no target"}, not ${target}`] : []),
    ...v.reasons,
  ];
  return { pass: v.pass && v.target === target && !duplicate, ...(v.missing ? { missing: true } : {}), reviewerTarget: v.target, reasons, neighbours,
    card: f?.card ?? null, near: f?.near ?? null, dropped: f?.dropped ?? [] };
}
