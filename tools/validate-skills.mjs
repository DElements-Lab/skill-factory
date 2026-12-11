#!/usr/bin/env node
// Validate an agent-skills repo before it reaches OpenClaw agents.
// Layout: a repo split into units keeps every skill in its unit, <platform>/skills/<slug>/SKILL.md or
// teams/<team>/skills/<slug>/SKILL.md (group = platform or team; + optional files), and nothing in the root skills/.
// A repo that is not split uses skills/<group>/<slug>/SKILL.md or skills/<slug>/SKILL.md. Plus assignments.conf with
// "<skill|group|*> <agent_id>" per line.
// Runs in CI (Harness pipeline) and again on the Mac mini with a trusted copy, so a PR that edits
// this file cannot weaken the check that guards installation.
// agents/<agent>/... holds a system coder's exported data (instructions, SOP, scripts): never installed, only
// scanned for credentials and size.
// Usage: node validate-skills.mjs <repo-root> [--plan <file>] [--agents-only]
//   exit 1 when any rule fails; --plan writes the install plan as "<agent> <slug> <path>" lines;
//   --agents-only checks just agents/ (for an export that has no skills/ or assignments.conf).
import { readFileSync, readdirSync, lstatSync, existsSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
const AGENT_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const MAX_SKILL_BYTES = 1024 * 1024;

// Credentials that must never be committed into a skill.
const SECRET_RULES = [
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["GitHub token", /\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/],
  ["AWS access key", /\bAKIA[0-9A-Z]{16}\b/],
  ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],
  ["API secret key (sk-...)", /\bsk-[A-Za-z0-9_-]{20,}\b/],
  ["Harness token", /\b(pat|sat)\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/],
];

// Placeholder credentials published in vendor docs; exact matches are ignored by SECRET_RULES.
const KNOWN_EXAMPLES = ["AKIAIOSFODNN7EXAMPLE", "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"];

// Commands an agent should never be told to run on the production Mac.
const DANGER_RULES = [
  ["pipe download into a shell", /\b(curl|wget)\b[^\n|]*\|\s*(sudo\s+)?(ba|z)?sh\b/],
  ["decode and execute", /base64\s+(-d|--decode)[^\n|]*\|\s*(ba|z)?sh\b/],
  ["recursive delete of / or home", /\brm\s+-[a-zA-Z]*r[a-zA-Z]*f?\s+(\/|~|\$HOME)(\s|$|\/\*)/],
  ["sudo", /\bsudo\s+/],
  ["world-writable chmod", /\bchmod\s+(-R\s+)?777\b/],
  ["read SSH keys", /~\/\.ssh\/|\$HOME\/\.ssh\//],
  ["read macOS keychain secrets", /\bsecurity\s+find-(generic|internet)-password\b/],
  ["edit OpenClaw config", /\.openclaw\/openclaw\.json/],
];

const errors = [];
const fail = (where, msg) => errors.push(`${where}: ${msg}`);

function walk(dir, files = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = lstatSync(p);
    if (st.isSymbolicLink()) fail(p, "symlinks are not allowed");
    else if (st.isDirectory()) walk(p, files);
    else files.push({ path: p, size: st.size });
  }
  return files;
}

function frontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  if (!m) return null;
  const fields = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([a-zA-Z_]+):\s*(.*)$/);
    if (kv) fields[kv[1]] = kv[2].replace(/^["']|["']$/g, "").trim();
  }
  return fields;
}

const root = process.argv[2];
const planIdx = process.argv.indexOf("--plan");
const planFile = planIdx > 0 ? process.argv[planIdx + 1] : null;
const agentsOnly = process.argv.includes("--agents-only");
if (!root || !existsSync(root) || (planIdx > 0 && !planFile)) {
  console.error("usage: node validate-skills.mjs <repo-root> [--plan <file>] [--agents-only]");
  process.exit(2);
}

// Discover skills: a directory with SKILL.md is a skill; a directory without one is a group of skills.
const skillsDir = join(root, "skills");
const isDir = (p) => lstatSync(p).isDirectory();
const skills = []; // { slug, group, path }
// No symlink at the top of the repo: existsSync/readdirSync follow one (even a dangling one on CI that resolves on a
// Mac), so a linked skills/, agents/ or platform folder would show CI one tree and the Mac another.
const linked = new Set(readdirSync(root).filter((n) => !n.startsWith(".") && lstatSync(join(root, n)).isSymbolicLink()));
for (const name of linked) fail(name, "symlinks are not allowed");
if (!agentsOnly && existsSync(skillsDir) && !linked.has("skills")) {
  for (const top of readdirSync(skillsDir).filter((n) => isDir(join(skillsDir, n)))) {
    if (existsSync(join(skillsDir, top, "SKILL.md"))) {
      skills.push({ slug: top, group: null, path: `skills/${top}` });
      continue;
    }
    if (!SLUG_RE.test(top)) fail(`skills/${top}`, "group name must be lowercase letters, digits and dashes");
    const children = readdirSync(join(skillsDir, top)).filter((n) => isDir(join(skillsDir, top, n)));
    if (children.length === 0) fail(`skills/${top}`, "neither a skill (no SKILL.md) nor a group of skills");
    for (const child of children) skills.push({ slug: child, group: top, path: `skills/${top}/${child}` });
  }
}
// Units: a top-level <platform>/ or a teams/<team>/ holding skills/ is a group named after that folder, and its skills/
// holds skill folders only, plus an optional README.md (it may be empty while the unit has none yet). Its other folders
// (sow/, programs/, mcp/, knowledge/) are never installed, but they are mirrored and indexed: scanned for credentials below.
// common-skills/ is the Common-Skills submodule: its own repo validates it.
const RESERVED_TOP = new Set(["skills", "agents", "tools", "teams", "common-skills"]);
const units = []; // { name, path }
function unitPaths() {
  const found = readdirSync(root).filter((n) => !n.startsWith(".") && !RESERVED_TOP.has(n) && isDir(join(root, n)));
  const teamsDir = join(root, "teams");
  if (!existsSync(teamsDir) || linked.has("teams") || !isDir(teamsDir)) return found;
  for (const name of readdirSync(teamsDir)) {
    if (lstatSync(join(teamsDir, name)).isSymbolicLink()) fail(`teams/${name}`, "symlinks are not allowed");
    else if (isDir(join(teamsDir, name))) found.push(`teams/${name}`);
  }
  return found;
}
if (!agentsOnly) {
  for (const path of unitPaths()) {
    const unitSkills = join(root, path, "skills");
    let st;
    try {
      st = lstatSync(unitSkills);
    } catch (e) {
      if (e.code === "ENOENT") continue; // no skills/ inside: not a unit
      throw e;
    }
    if (st.isSymbolicLink()) {
      fail(`${path}/skills`, "symlinks are not allowed");
      continue;
    }
    if (!st.isDirectory()) continue;
    const name = path.split("/").at(-1);
    if (!SLUG_RE.test(name)) fail(path, "platform or team folder name must be lowercase letters, digits and dashes");
    if (units.some((u) => u.name === name)) fail(path, `unit name "${name}" is used twice`);
    units.push({ name, path });
    for (const child of readdirSync(unitSkills)) {
      const entry = lstatSync(join(unitSkills, child));
      if (entry.isSymbolicLink()) fail(`${path}/skills/${child}`, "symlinks are not allowed");
      else if (entry.isDirectory()) skills.push({ slug: child, group: name, path: `${path}/skills/${child}` });
      else if (child !== "README.md") fail(`${path}/skills/${child}`, "only skill folders (and README.md) belong here");
    }
  }
  if (units.length) {
    const where = units.map((u) => `${u.path}/skills/`).join(", ");
    for (const s of skills.filter((x) => x.path.startsWith("skills/"))) fail(s.path, `this repo is split into units: move the skill to one of ${where}`);
  }
}
// A repo waiting for its first skill is valid (a skills/ folder or an empty unit); one with neither is a wrong path.
if (!agentsOnly && skills.length === 0 && units.length === 0 && !existsSync(skillsDir)) fail("skills/", "no skill directories found");
const bySlug = new Map();
for (const s of skills) {
  if (bySlug.has(s.slug)) fail(s.path, `skill name "${s.slug}" also used at ${bySlug.get(s.slug).path}`);
  else bySlug.set(s.slug, s);
}
const groups = new Set([...skills.map((s) => s.group).filter(Boolean), ...units.map((u) => u.name)]);
const AUTO_GROUP_RE = /^[a-z0-9][a-z0-9-]{0,58}-auto$/;

for (const { slug, path } of skills) {
  const dir = join(root, path);
  const where = path;
  if (!SLUG_RE.test(slug)) fail(where, "directory name must be lowercase letters, digits and dashes");
  const skillMd = join(dir, "SKILL.md");
  if (!existsSync(skillMd)) {
    fail(where, "missing SKILL.md");
    continue;
  }
  const fm = frontmatter(readFileSync(skillMd, "utf8"));
  if (!fm) fail(`${where}/SKILL.md`, "missing --- frontmatter --- block");
  else {
    if (fm.name !== slug) fail(`${where}/SKILL.md`, `frontmatter name "${fm.name ?? ""}" must equal "${slug}"`);
    if (!fm.description) fail(`${where}/SKILL.md`, "frontmatter description is required");
  }
  const files = walk(dir);
  const total = files.reduce((n, f) => n + f.size, 0);
  if (total > MAX_SKILL_BYTES) fail(where, `skill is ${total} bytes, limit ${MAX_SKILL_BYTES}`);
  for (const f of files) {
    const text = readFileSync(f.path, "utf8");
    const rel = relative(root, f.path);
    const scrubbed = KNOWN_EXAMPLES.reduce((t, ex) => t.split(ex).join(""), text);
    for (const [label, re] of SECRET_RULES) if (re.test(scrubbed)) fail(rel, `contains a ${label}`);
    for (const [label, re] of DANGER_RULES) if (re.test(text)) fail(rel, `dangerous command: ${label}`);
  }
}

// Exported system coder data: scanned like skill files for credentials, never installed.
const agentsDir = join(root, "agents");
let agentFiles = 0;
if (existsSync(agentsDir) && !linked.has("agents")) {
  for (const f of walk(agentsDir)) {
    const rel = relative(root, f.path);
    agentFiles++;
    if (f.size > MAX_SKILL_BYTES) {
      fail(rel, `file is ${f.size} bytes, limit ${MAX_SKILL_BYTES}`);
      continue;
    }
    const scrubbed = KNOWN_EXAMPLES.reduce((t, ex) => t.split(ex).join(""), readFileSync(f.path, "utf8"));
    for (const [label, re] of SECRET_RULES) if (re.test(scrubbed)) fail(rel, `contains a ${label}`);
  }
} else if (agentsOnly) fail("agents/", "missing");

// The rest of each unit (sow/, programs/, mcp/, knowledge/, a skills/README.md): credentials only, since
// programs may legitimately run commands and knowledge may hold large documents. Skill folders were checked above.
for (const { path: top } of units) {
  const files = [];
  for (const name of readdirSync(join(root, top))) {
    const p = join(root, top, name);
    const entry = lstatSync(p);
    if (name === "skills") {
      const readme = join(p, "README.md");
      if (existsSync(readme) && lstatSync(readme).isFile()) files.push({ path: readme });
    } else if (entry.isSymbolicLink()) fail(`${top}/${name}`, "symlinks are not allowed");
    else if (entry.isDirectory()) walk(p, files);
    else files.push({ path: p });
  }
  for (const f of files) {
    const rel = relative(root, f.path).split("\\").join("/");
    const scrubbed = KNOWN_EXAMPLES.reduce((t, ex) => t.split(ex).join(""), readFileSync(f.path, "utf8"));
    for (const [label, re] of SECRET_RULES) if (re.test(scrubbed)) fail(rel, `contains a ${label}`);
  }
}

// Assignments: "<skill|group|*> <agent_id>"; a group or * expands to every skill in it.
const assignFile = join(root, "assignments.conf");
const plan = new Map(); // "agent slug" -> path
if (agentsOnly) {
  // An export of agents/ only: nothing to install.
} else if (!existsSync(assignFile)) fail("assignments.conf", "missing");
else {
  const seen = new Set();
  readFileSync(assignFile, "utf8").split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/#.*/, "").trim();
    if (!line) return;
    const where = `assignments.conf:${i + 1}`;
    const parts = line.split(/\s+/);
    if (parts.length !== 2) return fail(where, 'expected "<skill|group|*> <agent_id>"');
    const [target, agent] = parts;
    if (!AGENT_RE.test(agent)) return fail(where, `invalid agent id "${agent}"`);
    if (seen.has(line)) return fail(where, "duplicate assignment");
    seen.add(line);
    let picked;
    if (target === "*") picked = skills;
    else if (bySlug.has(target)) picked = [bySlug.get(target)];
    else if (groups.has(target)) picked = skills.filter((s) => s.group === target);
    // A skill factory's "<name>-auto" group is assigned before its first skill lands (the publishing App may not write
    // this file), so an empty one installs nothing instead of failing, as a unit without skills does; any other unknown
    // target is still a typo.
    else if (AUTO_GROUP_RE.test(target)) picked = [];
    else return fail(where, `unknown skill or group "${target}"`);
    for (const s of picked) plan.set(`${agent} ${s.slug}`, s.path);
  });
}

if (errors.length) {
  console.log(`FAIL: ${errors.length} problem(s)`);
  for (const e of errors) console.log(`  - ${e}`);
  process.exit(1);
}
if (planFile) {
  const lines = [...plan].map(([key, path]) => `${key} ${path}`).sort();
  writeFileSync(planFile, lines.length ? lines.join("\n") + "\n" : "");
}
const agents = new Set([...plan.keys()].map((k) => k.split(" ")[0]));
console.log(`OK: ${skills.length} skill(s) in ${groups.size} group(s); ${plan.size} install(s) for ${agents.size} agent(s); ` +
  `${agentFiles} exported agent file(s) scanned`);
