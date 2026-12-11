#!/usr/bin/env node
// The factory's Harness and GitHub setup as code (SKILL-FACTORY.md §6, harness-setup.md B): the desired state is in
// infra/ (every value tied to one account is in infra/account.json), this script reads what the account has and makes
// it match. Running it again changes nothing. --dry-run prints the plan and writes nothing.
// Secrets: only their names are checked. Values are typed by the user in Harness; this script never reads or prints one.
// Usage: node bin/infra.mjs [--dry-run] [--only harness|github|targets] [--account infra/account.json]
//   targets (only with --only): rulesets of the target repositories, from infra/rulesets.json; not part of a plain run,
//   so a run without --only never writes to another repository.
//   Harness API key: $HARNESS_API_KEY, else the file named by $HARNESS_API_KEY_FILE, else harness.apiKeyFile of the
//   account file; a key file inside the repository is refused. GitHub: gh, logged in with admin rights on the repo.
// Exit: 0 in sync or applied · 1 error · 2 missing key or bad config · 3 done, but steps only the user can do remain.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const KEY_RE = /^(?:pat|sat)\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/; // <type>.<account>.<token id>.<secret>
const ID_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const GH_NAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,99})$/;
const NOT_FOUND_RE = /NOT_FOUND|not found|does ?n[o']t exist/i;

export class ConfigError extends Error {}

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const own = (o) => Object.entries(o).filter(([k]) => !k.startsWith("_"));
const clean = (o) => Object.fromEntries(own(o));
const show = (v) => { const s = JSON.stringify(v) ?? "undefined"; return s.length > 100 ? `${s.slice(0, 97)}...` : s; };

/** Fill "${a.b}" from the account file; "${a.b|num}" as the whole string gives a number. `_about` is a comment. */
export function render(value, account) {
  const lookup = (path) => {
    const v = path.split(".").reduce((o, k) => (isObj(o) ? o[k] : undefined), account);
    if (v === undefined || v === null || typeof v === "object") throw new ConfigError(`account file: no value for ${path}`);
    return String(v);
  };
  if (typeof value === "string") {
    const whole = /^\$\{([\w.]+)\|num\}$/.exec(value);
    if (whole) {
      const n = Number(lookup(whole[1]));
      if (!Number.isSafeInteger(n)) throw new ConfigError(`account file: ${whole[1]} is not a number`);
      return n;
    }
    return value.replace(/\$\{([\w.]+)\}/g, (_, p) => lookup(p));
  }
  if (Array.isArray(value)) return value.map((v) => render(v, account));
  if (isObj(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === "_about" ? v : render(v, account)]));
  return value;
}

/** Where `actual` differs from `desired`. Fields the server adds are ignored; arrays compare as sets. */
export function diff(desired, actual, path = "") {
  if (isObj(desired)) {
    if (!isObj(actual)) return [{ path, want: desired, have: actual }];
    return own(desired).flatMap(([k, v]) => diff(v, actual[k], path ? `${path}.${k}` : k));
  }
  if (Array.isArray(desired)) return sameSet(desired, actual) ? [] : [{ path, want: desired, have: actual }];
  return desired === actual ? [] : [{ path, want: desired, have: actual }];
}

function sameSet(desired, actual) {
  if (!Array.isArray(actual) || actual.length !== desired.length) return false;
  const left = [...actual];
  return desired.every((d) => {
    const i = left.findIndex((a) => diff(d, a).length === 0);
    if (i < 0) return false;
    left.splice(i, 1);
    return true;
  });
}

/** `actual` with `desired` written over it: an update keeps what the server added. */
export function merge(actual, desired) {
  if (!isObj(desired) || !isObj(actual)) return desired;
  const out = { ...actual };
  for (const [k, v] of own(desired)) out[k] = merge(actual[k], v);
  return out;
}

function withoutPaths(obj, paths) {
  const out = structuredClone(obj);
  for (const p of paths) {
    const keys = p.split(".");
    const parent = keys.slice(0, -1).reduce((o, k) => (isObj(o) ? o[k] : undefined), out);
    if (isObj(parent)) delete parent[keys.at(-1)];
  }
  return out;
}

const normYaml = (s) => String(s ?? "").replace(/\r\n/g, "\n").split("\n").map((l) => l.trimEnd()).join("\n").trim();

/** Account file: the names a request is built from must be plain identifiers. */
export function checkAccount(a) {
  const bad = [];
  const need = (ok, what) => ok || bad.push(what);
  need(/^https:\/\/[A-Za-z0-9.-]+(\/[A-Za-z0-9._-]+)*$/.test(a?.harness?.url ?? ""), "harness.url: https URL");
  need(/^[A-Za-z0-9_-]{1,64}$/.test(a?.harness?.account ?? ""), "harness.account: account id");
  for (const k of ["org", "project"]) need(ID_RE.test(a?.harness?.[k] ?? ""), `harness.${k}: identifier`);
  need(GH_NAME_RE.test(a?.github?.owner ?? "") && !String(a.github.owner).includes("."), "github.owner: account name");
  need(GH_NAME_RE.test(a?.github?.repo ?? "") && !/^\.\.?$/.test(a.github.repo), "github.repo: repository name");
  for (const k of ["appId", "installationId"]) need(/^\d{1,12}$/.test(String(a?.github?.[k] ?? "")), `github.${k}: digits`);
  for (const [k, v] of Object.entries(a?.connectors ?? {})) need(ID_RE.test(v), `connectors.${k}: identifier`);
  if (bad.length) throw new ConfigError(`account file: ${bad.join("; ")}`);
}

/** A pipeline file in git names its org, project, connectors and repo literally: they must match the account file. */
export function checkPipelineFile(text, account) {
  const problems = [];
  for (const [k, v] of [["orgIdentifier", account.harness.org], ["projectIdentifier", account.harness.project]]) {
    const m = new RegExp(`^\\s*${k}:\\s*(\\S+)\\s*$`, "m").exec(text);
    if (m?.[1] !== v) problems.push(`${k} is ${m?.[1] ?? "missing"}, account file says ${v}`);
  }
  const connectors = new Set(Object.values(account.connectors));
  for (const [, ref] of text.matchAll(/^\s*connectorRef:\s*(\S+)\s*$/gm)) if (!connectors.has(ref)) problems.push(`connectorRef ${ref} is not in the account file`);
  for (const [, repo] of text.matchAll(/^\s*repoName:\s*(\S+)\s*$/gm)) if (repo !== account.github.repo) problems.push(`repoName ${repo}, account file says ${account.github.repo}`);
  return problems;
}

/** The Harness API key, from the environment or a file outside the repository. The key itself is never in a message. */
export function readKey(env, account, root = ROOT) {
  let key = String(env.HARNESS_API_KEY ?? "").trim();
  let source = "HARNESS_API_KEY";
  if (!key) {
    const named = env.HARNESS_API_KEY_FILE || account.harness.apiKeyFile;
    if (!named) throw new ConfigError("no Harness API key: set HARNESS_API_KEY or HARNESS_API_KEY_FILE");
    const file = resolve(String(named).replace(/^~(?=$|[\\/])/, homedir()));
    if (!existsSync(file)) throw new ConfigError(`no Harness API key: set HARNESS_API_KEY or write the key to ${file}`);
    const rel = relative(realpathSync(root), realpathSync(file));
    if (!rel.startsWith("..") && !isAbsolute(rel)) throw new ConfigError(`key file ${file} is inside the repository: move it out`);
    key = readFileSync(file, "utf8").trim();
    source = file;
  }
  const m = KEY_RE.exec(key);
  if (!m) throw new ConfigError(`${source}: not a Harness API token (pat.… or sat.…)`);
  if (m[1] !== account.harness.account) throw new ConfigError(`${source}: the token is for another Harness account than the account file`);
  return key;
}

/** Harness REST: the key goes only in the x-api-key header. Returns { status, json }. */
export function harnessClient({ url, account, key, fetch: f = fetch }) {
  return async (method, path, { query = {}, body, yaml } = {}) => {
    const q = new URLSearchParams({ accountIdentifier: account });
    for (const [k, v] of Object.entries(query)) q.set(k, String(v));
    const headers = { "x-api-key": key, accept: "application/json" };
    let payload;
    if (yaml !== undefined) [headers["content-type"], payload] = ["application/yaml", yaml];
    else if (body !== undefined) [headers["content-type"], payload] = ["application/json", JSON.stringify(body)];
    const res = await f(`${url}${path}?${q}`, { method, headers, body: payload, signal: AbortSignal.timeout(30_000) });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = null; // YAML or empty body
    }
    return { status: res.status, json };
  };
}

/** gh api through spawnSync (no shell). Returns { status, json, err }. */
export function ghClient(run = spawnSync) {
  return (method, path, body) => {
    const args = ["api", "-X", method, "-H", "Accept: application/vnd.github+json", path];
    if (body !== undefined) args.push("--input", "-");
    const r = run("gh", args, { input: body === undefined ? "" : JSON.stringify(body), encoding: "utf8", timeout: 60_000 });
    if (r.error) throw new Error(`gh: ${r.error.code ?? r.error.message}`);
    if (r.status !== 0) {
      const m = /\(HTTP (\d{3})\)/.exec(r.stderr ?? "");
      return { status: m ? Number(m[1]) : 0, json: null, err: String(r.stderr ?? "").trim().slice(0, 300) };
    }
    return { status: 200, json: r.stdout?.trim() ? JSON.parse(r.stdout) : null };
  };
}

const notFound = (r) => r.status === 404 || (r.status === 400 && NOT_FOUND_RE.test(`${r.json?.code ?? ""} ${r.json?.message ?? ""}`));
/** The URL of a custom webhook trigger holds its token, and whoever has the URL can start the pipeline. */
const hideHook = (s) => String(s).replace(/(webhook\/custom\/)[^\s"'?]+/gi, "$1***");
const failed = (what, r) => new Error(`${what}: HTTP ${r.status} ${r.json?.code ?? ""} ${hideHook(r.json?.message ?? r.err ?? "").slice(0, 200)}`.trim());

/** Plan and outcome of one run: lines printed as they happen, counts for the exit code. */
export function newContext({ dry = false, h, gh, log = console.log }) {
  const ctx = { dry, h, gh, ready: new Set(), changes: 0, userSteps: 0 };
  ctx.same = (what) => log(`  = ${what}`);
  ctx.change = (sign, what, d = []) => {
    ctx.changes++;
    const verb = sign === "+" ? "create" : "update";
    log(`  ${sign} ${what}: ${dry ? `would ${verb}` : verb}`);
    for (const x of d) log(`      ${x.path || "(value)"}: ${show(x.have)} -> ${show(x.want)}`);
  };
  ctx.skip = (what, missing) => log(`  - ${what}: waits for ${missing.join(", ")}`);
  ctx.user = (what) => { ctx.userSteps++; log(`  ! USER: ${what}`); };
  ctx.waits = (what, requires = []) => {
    const missing = requires.filter((r) => !ctx.ready.has(r));
    if (missing.length) ctx.skip(what, missing);
    return missing.length > 0;
  };
  return ctx;
}

async function send(ctx, what, [method, path, opts]) {
  const r = await ctx.h(method, path, opts);
  if (r.status >= 300) throw failed(`${what}: ${method}`, r);
  return r;
}

/** Create the entity when missing, update it when it differs; `ready` then holds `<kind>:<id>` for what depends on it. */
async function upsert(ctx, { kind, id, desired, get, pick, create, update }) {
  const what = `${kind} ${id}`;
  if (ctx.waits(what, desired._requires)) return null;
  const r = await ctx.h("GET", get[0], { query: get[1] });
  const actual = r.status === 200 ? pick(r.json) : undefined;
  if (r.status !== 200 && !notFound(r)) throw failed(`${what}: read`, r);
  ctx.ready.add(`${kind}:${id}`);
  if (actual == null) {
    ctx.change("+", what);
    if (!ctx.dry) await send(ctx, what, create(clean(desired)));
    return { created: true };
  }
  const want = withoutPaths(clean(desired), desired._createOnly ?? []);
  const d = diff(want, actual);
  if (!d.length) ctx.same(what);
  else if (!update) ctx.user(`${what} differs from infra/ (${d.map((x) => x.path).join(", ")}); this script does not move it, fix by hand`);
  else {
    ctx.change("~", what, d);
    if (!ctx.dry) await send(ctx, what, update(merge(actual, want)));
  }
  return { actual };
}

/** Harness part, in dependency order. `spec` is infra/harness.json rendered with the account file. */
export async function syncHarness(ctx, spec, account, readText = (p) => readFileSync(join(ROOT, p), "utf8")) {
  const org = account.harness.org;
  const project = account.harness.project;
  const scope = { orgIdentifier: org, projectIdentifier: project };

  for (const p of spec.pipelines) {
    const problems = checkPipelineFile(readText(p.filePath), account);
    if (problems.length) throw new ConfigError(`${p.filePath}: ${problems.join("; ")}`);
  }

  await upsert(ctx, { kind: "project", id: project, desired: spec.project,
    get: [`/ng/api/projects/${project}`, { orgIdentifier: org }], pick: (j) => j?.data?.project,
    create: (b) => ["POST", "/ng/api/projects", { query: { orgIdentifier: org }, body: { project: b } }],
    update: (b) => ["PUT", `/ng/api/projects/${project}`, { query: { orgIdentifier: org }, body: { project: b } }] });

  for (const s of spec.secrets) {
    const r = await ctx.h("GET", `/ng/api/v2/secrets/${s.identifier}`, { query: scope });
    if (r.status === 200) {
      ctx.ready.add(`secret:${s.identifier}`);
      ctx.same(`secret ${s.identifier} (name only)`);
    } else if (notFound(r)) ctx.user(`create secret ${s.identifier} (${s.type}) in project ${project}: ${s.for}`);
    else throw new Error(`secret ${s.identifier}: read: HTTP ${r.status}`); // the body is never shown for secrets
  }

  for (const c of spec.connectors) {
    await upsert(ctx, { kind: "connector", id: c.identifier, desired: c,
      get: [`/ng/api/connectors/${c.identifier}`, scope], pick: (j) => j?.data?.connector,
      create: (b) => ["POST", "/ng/api/connectors", { body: { connector: b } }],
      update: (b) => ["PUT", "/ng/api/connectors", { body: { connector: b } }] });
  }

  for (const v of spec.variables) {
    await upsert(ctx, { kind: "variable", id: v.identifier, desired: v,
      get: [`/ng/api/variables/${v.identifier}`, scope], pick: (j) => j?.data?.variable,
      create: (b) => ["POST", "/ng/api/variables", { body: { variable: b } }],
      update: (b) => ["PUT", "/ng/api/variables", { body: { variable: b } }] });
  }

  // Remote pipelines: the YAML lives in git; Harness only registers where. A moved file is fixed by hand.
  for (const p of spec.pipelines) {
    const desired = { identifier: p.identifier, storeType: "REMOTE", gitDetails: { filePath: p.filePath }, _requires: p._requires };
    await upsert(ctx, { kind: "pipeline", id: p.identifier, desired,
      get: [`/pipeline/api/pipelines/summary/${p.identifier}`, scope], pick: (j) => j?.data,
      create: () => ["POST", "/pipeline/api/pipelines/import", { query: { ...scope, pipelineIdentifier: p.identifier,
        connectorRef: account.connectors.github, repoName: account.github.repo, branch: "main", filePath: p.filePath,
        isHarnessCodeRepo: false }, body: { pipelineName: p.identifier, pipelineDescription: p.description ?? "" } }],
      update: null });
  }

  for (const g of spec.userGroups) {
    const r = await upsert(ctx, { kind: "userGroup", id: g.identifier, desired: g,
      get: [`/ng/api/user-groups/${g.identifier}`, scope], pick: (j) => j?.data,
      create: (b) => ["POST", "/ng/api/user-groups", { query: scope, body: b }],
      update: (b) => ["PUT", "/ng/api/user-groups", { query: scope, body: b }] });
    if (r && !(r.actual?.users?.length > 0)) ctx.user(`add members to user group ${g.identifier} (people are per account)`);
  }

  for (const rg of spec.resourceGroups) {
    await upsert(ctx, { kind: "resourceGroup", id: rg.identifier, desired: rg,
      get: [`/resourcegroup/api/v2/resourcegroup/${rg.identifier}`, scope], pick: (j) => j?.data?.resourceGroup,
      create: (b) => ["POST", "/resourcegroup/api/v2/resourcegroup", { query: scope, body: { resourceGroup: b } }],
      update: (b) => ["PUT", `/resourcegroup/api/v2/resourcegroup/${rg.identifier}`, { query: scope, body: { resourceGroup: b } }] });
  }

  // Role bindings: added when missing, never removed (a binding made by hand stays).
  const lr = await ctx.h("GET", "/authz/api/roleassignments", { query: { ...scope, pageIndex: 0, pageSize: 100 } });
  if (lr.status !== 200 && !notFound(lr)) throw failed("role assignments: read", lr);
  const have = (lr.status === 200 ? lr.json?.data?.content ?? [] : []).map((x) => x.roleAssignment ?? x);
  for (const b of spec.roleBindings) {
    const what = `roleBinding ${b.userGroup} ${b.role} on ${b.resourceGroup}`;
    const requires = [`userGroup:${b.userGroup}`, ...(b.resourceGroup.startsWith("_") ? [] : [`resourceGroup:${b.resourceGroup}`])];
    if (ctx.waits(what, requires)) continue;
    const found = have.some((a) => a.principal?.identifier === b.userGroup && a.principal?.type === "USER_GROUP"
      && a.roleIdentifier === b.role && a.resourceGroupIdentifier === b.resourceGroup);
    if (found) ctx.same(what);
    else {
      ctx.change("+", what);
      if (!ctx.dry) await send(ctx, what, ["POST", "/authz/api/roleassignments", { query: scope, body: {
        resourceGroupIdentifier: b.resourceGroup, roleIdentifier: b.role,
        principal: { identifier: b.userGroup, type: "USER_GROUP" }, disabled: false } }]);
    }
  }

  // Triggers: YAML compared as text, the form the account shows in its YAML view. The reply of a custom webhook trigger
  // also carries its URL with the token: only data.yaml is read, and what the account has is never printed for one.
  for (const t of spec.triggers) {
    const what = `trigger ${t.identifier}`;
    if (ctx.waits(what, t._requires)) continue;
    const yaml = render(readText(t.file), account);
    const query = { ...scope, targetIdentifier: t.pipeline };
    const r = await ctx.h("GET", `/pipeline/api/triggers/${t.identifier}`, { query });
    if (r.status !== 200 && !notFound(r)) throw failed(`${what}: read`, r);
    const actual = r.status === 200 ? r.json?.data?.yaml : undefined;
    if (actual == null) {
      ctx.change("+", what);
      if (!ctx.dry) await send(ctx, what, ["POST", "/pipeline/api/triggers", { query, yaml }]);
    } else if (normYaml(actual) === normYaml(yaml)) ctx.same(what);
    else {
      const [a, w] = [normYaml(actual).split("\n"), normYaml(yaml).split("\n")];
      const i = w.findIndex((l, k) => l !== a[k]);
      const line = i < 0 ? w.length : i;
      const custom = /^\s*type: Custom$/m.test(`${normYaml(actual)}\n${normYaml(yaml)}`);
      ctx.change("~", what, [{ path: `line ${line + 1}`, have: custom ? "(not shown)" : a[line], want: w[line] }]);
      if (!ctx.dry) await send(ctx, what, ["PUT", `/pipeline/api/triggers/${t.identifier}`, { query, yaml }]);
    }
  }
}

/** GitHub part: the repository must exist (the user makes it); webhook to Harness; rulesets. */
export async function syncGithub(ctx, spec, account) {
  const base = `repos/${account.github.owner}/${account.github.repo}`;
  const call = (method, path, body, what) => {
    const r = ctx.gh(method, path, body);
    if (r.status !== 200) throw failed(`${what}: ${method}`, r);
    return r.json;
  };
  const repo = ctx.gh("GET", base);
  if (repo.status === 404) return ctx.user(`create the private repository ${account.github.owner}/${account.github.repo} (or gh cannot see it)`);
  if (repo.status !== 200) throw failed("repository: read", repo);

  const w = spec.webhook;
  const hooks = call("GET", `${base}/hooks`, undefined, "webhooks");
  const hook = hooks.find((x) => x.config?.url === w.config.url);
  if (!hook) {
    ctx.change("+", "webhook to Harness");
    if (!ctx.dry) call("POST", `${base}/hooks`, { name: "web", ...w }, "webhook");
  } else {
    const d = diff(w, hook);
    if (!d.length) ctx.same("webhook to Harness");
    else {
      ctx.change("~", "webhook to Harness", d);
      if (!ctx.dry) call("PATCH", `${base}/hooks/${hook.id}`, w, "webhook");
    }
  }

  syncRulesets(ctx, base, spec.rulesets, call);
}

/** Rulesets of one repository, matched by name; rulesets with other names are left alone. */
function syncRulesets(ctx, base, rulesets, call, label = "") {
  const list = call("GET", `${base}/rulesets`, undefined, `${label}rulesets`);
  for (const rs of rulesets) {
    const what = `${label}ruleset ${rs.name}`;
    const found = list.find((x) => x.name === rs.name && (x.source_type ?? "Repository") === "Repository");
    if (!found) {
      ctx.change("+", what);
      if (!ctx.dry) call("POST", `${base}/rulesets`, rs, what);
      continue;
    }
    const d = diff(rs, call("GET", `${base}/rulesets/${found.id}`, undefined, what));
    if (!d.length) ctx.same(what);
    else {
      ctx.change("~", what, d);
      if (!ctx.dry) call("PUT", `${base}/rulesets/${found.id}`, rs, what);
    }
  }
}

/** infra/rulesets.json for one repository: its pathSet in place of "@block", the shared exceptions in place of "@allow". */
export function targetRulesets(spec, repo) {
  const set = spec.pathSets?.[spec.repos?.[repo]];
  if (!Array.isArray(set) || !set.length) throw new ConfigError(`rulesets: ${repo} names no pathSet`);
  const fill = (v) => (v === "@block" ? [...set] : v === "@allow" ? [...(spec.allowPaths ?? [])]
    : Array.isArray(v) ? v.map(fill) : isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)])) : v);
  return spec.rulesets.map(fill);
}

/** Repositories of the departments in factory.json "waiting": the factory's Apps are not installed there yet. */
export const waitingRepos = (factory) => new Set((factory.waiting ?? []).map((d) => factory.targets?.[d]).filter(Boolean));

/**
 * Rulesets of the factory's target repositories (SKILL-FACTORY.md §7). A repository gh cannot see is the user's step.
 * So is a ruleset naming the publishing App on a repository in `waiting`: GitHub refuses it (HTTP 422) until the App is installed.
 */
export async function syncTargets(ctx, spec, account, waiting = new Set()) {
  for (const repo of Object.keys(spec.repos ?? {})) {
    if (!GH_NAME_RE.test(repo) || /^\.\.?$/.test(repo)) throw new ConfigError(`rulesets: bad repository name ${repo}`);
    const base = `repos/${account.github.owner}/${repo}`;
    const r = ctx.gh("GET", base);
    if (r.status === 404) {
      ctx.user(`create ${account.github.owner}/${repo} (or give gh admin rights on it)`);
      continue;
    }
    if (r.status !== 200) throw failed(`${repo}: read`, r);
    const call = (method, path, body, what) => {
      const res = ctx.gh(method, path, body);
      if (res.status !== 200) throw failed(`${what}: ${method}`, res);
      return res.json;
    };
    const needsApp = (rs) => waiting.has(repo) && rs.bypass_actors.some((b) => b.actor_type === "Integration");
    const all = targetRulesets(spec, repo);
    syncRulesets(ctx, base, all.filter((rs) => !needsApp(rs)), call, `${repo} `);
    for (const rs of all.filter(needsApp)) ctx.user(`${repo} ruleset ${rs.name}: install the publishing App on the repository, take its department out of "waiting" in config/factory.json, run again`);
  }
}

/** The whole run; returns the exit code. */
export async function run({ argv = process.argv.slice(2), env = process.env, fetch: f = fetch, gh = ghClient(), log = console.log, root = ROOT } = {}) {
  const { values } = parseArgs({ args: argv, options: { "dry-run": { type: "boolean", default: false },
    only: { type: "string" }, account: { type: "string", default: "infra/account.json" } } });
  const readJson = (p) => JSON.parse(readFileSync(resolve(root, p), "utf8"));
  try {
    if (values.only && !["harness", "github", "targets"].includes(values.only)) throw new ConfigError("--only: harness, github or targets");
    const account = readJson(values.account);
    checkAccount(account);
    const parts = values.only ? [values.only] : ["harness", "github"];
    const key = parts.includes("harness") ? readKey(env, account, root) : null;
    const ctx = newContext({ dry: values["dry-run"], gh, log,
      h: key && harnessClient({ url: account.harness.url, account: account.harness.account, key, fetch: f }) });
    if (parts.includes("harness")) {
      log(`harness ${account.harness.account}/${account.harness.org}/${account.harness.project}`);
      await syncHarness(ctx, render(readJson("infra/harness.json"), account), account,
        (p) => readFileSync(resolve(root, p), "utf8"));
    }
    if (parts.includes("github")) {
      log(`github ${account.github.owner}/${account.github.repo}`);
      await syncGithub(ctx, render(readJson("infra/github.json"), account), account);
    }
    if (parts.includes("targets")) {
      log(`targets ${account.github.owner}: rulesets of the target repositories`);
      await syncTargets(ctx, render(readJson("infra/rulesets.json"), account), account, waitingRepos(readJson("config/factory.json")));
    }
    log(`${ctx.dry ? "dry run: " : ""}${ctx.changes} change(s)${ctx.dry ? " planned" : " made"}, ${ctx.userSteps} user step(s)`);
    return ctx.userSteps ? 3 : 0;
  } catch (err) {
    log(`ERROR ${err.message}`);
    return err instanceof ConfigError ? 2 : 1;
  }
}

const invoked = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (invoked) process.exitCode = await run();
