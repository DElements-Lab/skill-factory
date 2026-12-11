// bin/infra.mjs against a fake Harness API (fetch) and a fake gh: what an empty account gets, that a second run
// changes nothing, what --dry-run writes (nothing), and that keys and secret values never show up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkPipelineFile, diff, merge, readKey, render, run, targetRulesets, waitingRepos } from "../bin/infra.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ACCOUNT = JSON.parse(readFileSync(join(ROOT, "infra/account.json"), "utf8"));
const KEY = `sat.${ACCOUNT.harness.account}.tok123.S3cr3tValue`;
const ENV = { HARNESS_API_KEY: KEY };

/** In-memory Harness: entities by kind, the routes bin/infra.mjs uses, server-added fields to ignore. */
function fakeHarness() {
  const db = { project: {}, connector: {}, variable: {}, secret: {}, pipeline: {}, userGroup: {}, resourceGroup: {}, trigger: {} };
  const roles = [];
  const calls = [];
  const res = (status, body) => ({ status, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
  const nf = res(404, { code: "ENTITY_NOT_FOUND", message: "Entity not found" });
  const stamp = (o) => ({ ...structuredClone(o), createdAt: 1, tags: o.tags ?? {} });
  const routes = [
    ["project", /^\/ng\/api\/projects(?:\/(\w+))?$/, "project"],
    ["connector", /^\/ng\/api\/connectors(?:\/(\w+))?$/, "connector"],
    ["variable", /^\/ng\/api\/variables(?:\/(\w+))?$/, "variable"],
    ["userGroup", /^\/ng\/api\/user-groups(?:\/(\w+))?$/, null],
    ["resourceGroup", /^\/resourcegroup\/api\/v2\/resourcegroup(?:\/(\w+))?$/, "resourceGroup"],
  ];
  const fetch = async (url, init) => {
    const u = new URL(url);
    const p = u.pathname.replace(/^\/gateway/, "");
    const q = Object.fromEntries(u.searchParams);
    const body = init.headers["content-type"] === "application/json" ? JSON.parse(init.body) : init.body;
    calls.push({ method: init.method, path: p, query: q, headers: init.headers, body, url });
    if (q.accountIdentifier !== ACCOUNT.harness.account) return res(401, { code: "INVALID_TOKEN" });
    for (const [kind, re, wrap] of routes) {
      const m = re.exec(p);
      if (!m) continue;
      if (init.method === "GET") {
        const e = db[kind][m[1]];
        return e ? res(200, { data: wrap ? { [wrap]: e } : e }) : nf;
      }
      const e = wrap ? body[wrap] : body;
      const extra = kind === "userGroup" ? { users: db.userGroup[e.identifier]?.users ?? [] } : {};
      db[kind][e.identifier] = { ...stamp(e), ...extra };
      return res(200, { status: "SUCCESS" });
    }
    let m;
    if ((m = /^\/ng\/api\/v2\/secrets\/(\w+)$/.exec(p))) {
      return db.secret[m[1]] ? res(200, { data: { secret: { identifier: m[1], spec: { value: null } } } }) : nf;
    }
    if ((m = /^\/pipeline\/api\/pipelines\/summary\/(\w+)$/.exec(p))) {
      return db.pipeline[m[1]] ? res(200, { data: db.pipeline[m[1]] }) : res(400, { code: "INVALID_REQUEST", message: `Pipeline [${m[1]}] does not exist` });
    }
    if (p === "/pipeline/api/pipelines/import" && init.method === "POST") {
      db.pipeline[q.pipelineIdentifier] = { identifier: q.pipelineIdentifier, storeType: "REMOTE", connectorRef: q.connectorRef,
        gitDetails: { filePath: q.filePath, repoName: q.repoName, branch: q.branch } };
      return res(200, { status: "SUCCESS" });
    }
    if (p === "/authz/api/roleassignments") {
      if (init.method === "GET") return res(200, { data: { content: roles.map((r) => ({ roleAssignment: r })) } });
      roles.push({ identifier: `ra${roles.length}`, managed: false, ...body });
      return res(200, { status: "SUCCESS" });
    }
    if ((m = /^\/pipeline\/api\/triggers(?:\/(\w+))?$/.exec(p))) {
      if (init.method === "GET") return db.trigger[m[1]] ? res(200, { data: { identifier: m[1], yaml: db.trigger[m[1]] } }) : nf;
      assert.equal(init.headers["content-type"], "application/yaml");
      db.trigger[/^\s*identifier:\s*(\S+)/m.exec(body)[1]] = body;
      return res(200, { status: "SUCCESS" });
    }
    return res(404, { code: "NO_ROUTE", message: `${init.method} ${p}` });
  };
  return { db, roles, calls, fetch, writes: () => calls.filter((c) => c.method !== "GET") };
}

/** In-memory gh api. */
function fakeGh({ repo = true } = {}) {
  const state = { hooks: [], rulesets: [], calls: [] };
  const gh = (method, path, body) => {
    state.calls.push({ method, path, body });
    const base = `repos/${ACCOUNT.github.owner}/${ACCOUNT.github.repo}`;
    const ok = (json) => ({ status: 200, json });
    if (!repo) return { status: 404, json: null, err: "gh: Not Found (HTTP 404)" };
    if (path === base) return ok({ private: true, default_branch: "main" });
    if (path === `${base}/hooks`) {
      if (method === "GET") return ok(state.hooks);
      state.hooks.push({ id: 7, type: "Repository", ...structuredClone(body), config: { ...body.config } });
      return ok(state.hooks.at(-1));
    }
    if (path === `${base}/rulesets`) {
      if (method === "GET") return ok(state.rulesets.map(({ id, name }) => ({ id, name, source_type: "Repository" })));
      state.rulesets.push({ id: 42, source_type: "Repository", bypass_actors: [], ...structuredClone(body) });
      return ok(state.rulesets.at(-1));
    }
    const m = new RegExp(`^${base}/rulesets/(\\d+)$`).exec(path);
    if (m && method === "GET") return ok(state.rulesets.find((r) => r.id === Number(m[1])));
    return { status: 404, json: null, err: `gh: Not Found (HTTP 404) ${method} ${path}` };
  };
  return { state, gh };
}

const go = async (args, { h, g, env = ENV } = {}) => {
  const lines = [];
  const code = await run({ argv: args, env, fetch: h?.fetch, gh: g?.gh, log: (l) => lines.push(l) });
  return { code, out: lines.join("\n") };
};

test("render: account values, |num for numbers, an unknown name stops the run; _about stays as written", () => {
  assert.deepEqual(render({ a: "x/${github.owner}/${github.repo}", n: "${github.appId|num}", _about: "${nope}" }, ACCOUNT),
    { a: `x/${ACCOUNT.github.owner}/${ACCOUNT.github.repo}`, n: Number(ACCOUNT.github.appId), _about: "${nope}" });
  assert.throws(() => render("${github.nope}", ACCOUNT), /no value for github\.nope/);
});

test("diff and merge: server-added fields are ignored and kept, arrays compare as sets", () => {
  const actual = { a: 1, extra: true, list: [{ type: "x", p: 1 }, { type: "y" }], tags: ["b", "a"] };
  assert.deepEqual(diff({ a: 1, list: [{ type: "y" }, { type: "x" }], tags: ["a", "b"] }, actual), []);
  assert.deepEqual(diff({ a: 2 }, actual).map((d) => d.path), ["a"]);
  assert.deepEqual(diff({ tags: ["a"] }, actual).map((d) => d.path), ["tags"]);
  assert.deepEqual(merge(actual, { a: 2, _requires: ["q"] }), { ...actual, a: 2 });
});

test("pipeline files in git match the account file; another org is reported", () => {
  for (const p of JSON.parse(readFileSync(join(ROOT, "infra/harness.json"), "utf8")).pipelines) {
    assert.deepEqual(checkPipelineFile(readFileSync(join(ROOT, p.filePath), "utf8"), ACCOUNT), [], p.filePath);
  }
  const text = readFileSync(join(ROOT, ".harness/sf_ci.yaml"), "utf8");
  const other = { ...ACCOUNT, harness: { ...ACCOUNT.harness, org: "Other_Org" } };
  assert.match(checkPipelineFile(text, other).join(), /orgIdentifier is TL_Delements, account file says Other_Org/);
});

test("Harness key: environment, else a file outside the repository; never inside it, never another account's, never echoed", () => {
  const dir = mkdtempSync(join(tmpdir(), "sf-infra-"));
  const file = join(dir, "key");
  writeFileSync(file, `${KEY}\n`);
  assert.equal(readKey(ENV, ACCOUNT), KEY);
  assert.equal(readKey({ HARNESS_API_KEY_FILE: file }, ACCOUNT), KEY);
  assert.throws(() => readKey({ HARNESS_API_KEY_FILE: join(dir, "none") }, ACCOUNT), /no Harness API key/);
  assert.throws(() => readKey({ HARNESS_API_KEY_FILE: join(ROOT, "infra/account.json") }, ACCOUNT), /inside the repository/);
  for (const bad of ["sat.OtherAccount.t.S3cr3tValue", "S3cr3tValue"]) {
    assert.throws(() => readKey({ HARNESS_API_KEY: bad }, ACCOUNT), (e) => !e.message.includes("S3cr3tValue"));
  }
});

test("no key: the run stops before any call and says where the key goes", async () => {
  const h = fakeHarness();
  const g = fakeGh();
  const { code, out } = await go([], { h, g, env: { HARNESS_API_KEY_FILE: join(tmpdir(), "sf-no-such-key") } });
  assert.equal(code, 2);
  assert.match(out, /no Harness API key/);
  assert.equal(h.calls.length + g.state.calls.length, 0);
});

test("empty account: dry run plans and writes nothing; the real run builds it; a second run changes nothing", async () => {
  const h = fakeHarness();
  h.db.secret.sf_app_connect_key = true; // typed by the user; the model keys are not there yet
  const g = fakeGh();

  const dry = await go(["--dry-run"], { h, g });
  assert.equal(dry.code, 3, dry.out);
  assert.equal(h.writes().length, 0);
  assert.equal(g.state.calls.filter((c) => c.method !== "GET").length, 0);
  assert.match(dry.out, /\+ project skill_factory: would create/);
  assert.match(dry.out, /\+ ruleset main-protect: would create/);

  const first = await go([], { h, g });
  assert.equal(first.code, 3, first.out);
  assert.deepEqual(Object.keys(h.db.connector).sort(), ["dockerhub_anon_sf", "gh_skill_factory"]);
  assert.equal(h.db.connector.gh_skill_factory.spec.authentication.spec.spec.privateKeyRef, "sf_app_connect_key");
  assert.equal(h.db.variable.sf_pause.spec.fixedValue, "false");
  assert.equal(h.db.pipeline.sf_ci.gitDetails.filePath, ".harness/sf_ci.yaml");
  assert.equal(h.db.pipeline.sf_nightly.gitDetails.filePath, ".harness/sf_nightly.yaml");
  assert.equal(h.db.pipeline.sf_revert.gitDetails.filePath, ".harness/sf_revert.yaml");
  assert.match(h.db.trigger.trg_sf_pr, /pipelineBranchName: main/);
  assert.match(h.db.trigger.trg_sf_pr, /orgIdentifier: TL_Delements\n/);
  assert.deepEqual(h.roles.map((r) => `${r.principal.identifier}/${r.roleIdentifier}`).sort(),
    ["sf_admins/_project_admin", "sf_operators/_project_viewer"]);
  assert.equal(g.state.rulesets[0].rules.find((r) => r.type === "required_status_checks")
    .parameters.required_status_checks[0].integration_id, 6092486);
  assert.equal(g.state.hooks.length, 1);
  // order: the project before what lives in it, the pipeline before its trigger
  const order = h.writes().map((c) => c.path);
  assert.ok(order.indexOf("/ng/api/projects") < order.indexOf("/ng/api/connectors"));
  assert.ok(order.indexOf("/pipeline/api/pipelines/import") < order.indexOf("/pipeline/api/triggers"));
  assert.match(first.out, /USER: create secret sf_model_key_openai \(SecretText\)/);
  assert.match(first.out, /USER: create secret sf_model_key_gemini \(SecretText\)/);
  assert.match(first.out, /USER: add members to user group sf_admins/);
  assert.match(first.out, /USER: create secret sf_app_publish_key \(SecretFile\)/);
  assert.match(first.out, /USER: create secret sf_app_read_key \(SecretFile\)/);
  assert.deepEqual(Object.keys(h.db.resourceGroup ?? {}), []); // none: the Free plan has no custom resource groups

  const before = h.writes().length;
  const second = await go([], { h, g });
  assert.equal(h.writes().length, before, second.out);
  assert.match(second.out, /0 change\(s\) made/);
  for (const c of h.calls) {
    assert.equal(c.headers["x-api-key"], KEY);
    assert.ok(!c.url.includes(KEY) && !JSON.stringify(c.body ?? "").includes(KEY));
  }
  assert.ok(!`${dry.out}${first.out}${second.out}`.includes("S3cr3tValue"));
});

test("a missing secret holds back the connector that needs it, and what needs that connector", async () => {
  const h = fakeHarness();
  const { code, out } = await go(["--only", "harness"], { h });
  assert.equal(code, 3);
  assert.equal(h.db.connector.gh_skill_factory, undefined);
  assert.ok(h.db.connector.dockerhub_anon_sf);
  assert.match(out, /- connector gh_skill_factory: waits for secret:sf_app_connect_key/);
  assert.match(out, /- pipeline sf_ci: waits for connector:gh_skill_factory/);
  assert.match(out, /- trigger trg_sf_pr: waits for pipeline:sf_ci/);
});

test("drift: a changed connector or trigger is put back, keeping server fields; sf_pause set by people stays", async () => {
  const h = fakeHarness();
  h.db.secret.sf_app_connect_key = true;
  h.db.secret.sf_model_key_openai = true;
  const g = fakeGh();
  await go([], { h, g });
  h.db.variable.sf_pause.spec.fixedValue = "true";
  h.db.connector.dockerhub_anon_sf.spec.executeOnDelegate = true;
  h.db.trigger.trg_sf_pr = h.db.trigger.trg_sf_pr.replace("pipelineBranchName: main", "pipelineBranchName: feat/x").replace(/\n/g, "\r\n");
  const { out } = await go(["--only", "harness"], { h });
  assert.match(out, /~ connector dockerhub_anon_sf: update\n {6}spec\.executeOnDelegate: true -> false/);
  assert.match(out, /~ trigger trg_sf_pr: update\n {6}line 12: "  pipelineBranchName: feat\/x" -> "  pipelineBranchName: main"/);
  assert.doesNotMatch(out, /variable sf_pause: update/);
  assert.equal(h.db.variable.sf_pause.spec.fixedValue, "true");
  assert.equal(h.db.connector.dockerhub_anon_sf.createdAt, 1);
  assert.match(h.db.trigger.trg_sf_pr, /pipelineBranchName: main/);
});

test("a custom webhook trigger: its URL and token are in Harness's replies and never in the output", async () => {
  const h = fakeHarness();
  h.db.secret.sf_app_connect_key = true;
  await go(["--only", "harness"], { h });
  const url = "https://app.harness.io/gateway/pipeline/api/webhook/custom/T0kenValue/v3?accountIdentifier=a";
  h.db.trigger.trg_sf_signals = `${h.db.trigger.trg_sf_signals.replace("  enabled: true", `  customWebhookToken: T0kenValue\n  webhookUrl: ${url}\n  enabled: true`)}`;
  let refuse = false;
  const f = async (u, init) => {
    if (refuse && init.method === "PUT") return { status: 400, text: async () => JSON.stringify({ code: "INVALID_REQUEST", message: `bad trigger ${url}` }) };
    const r = await h.fetch(u, init);
    if (!/\/triggers\/trg_sf_signals/.test(u) || init.method !== "GET") return r;
    const j = JSON.parse(await r.text());
    return { status: 200, text: async () => JSON.stringify({ data: { ...j.data, webhookUrl: url, webhookCurlCommand: `curl ${url}` } }) };
  };
  const dry = await go(["--only", "harness", "--dry-run"], { h: { fetch: f } });
  assert.match(dry.out, /~ trigger trg_sf_signals: would update\n {6}line \d+: "\(not shown\)" -> /);
  refuse = true;
  const real = await go(["--only", "harness"], { h: { fetch: f } });
  assert.match(real.out, /ERROR trigger trg_sf_signals: PUT: HTTP 400 INVALID_REQUEST bad trigger .*webhook\/custom\/\*\*\*\?/);
  assert.ok(!`${dry.out}${real.out}`.includes("T0kenValue"));
});

test("GitHub only: no Harness key needed; a missing repository is the user's step", async () => {
  const g = fakeGh({ repo: false });
  const { code, out } = await go(["--only", "github"], { g, env: {} });
  assert.equal(code, 3);
  assert.match(out, /USER: create the private repository DElements-Lab\/skill-factory/);
});

/** In-memory gh api over several repositories: rulesets only. */
function fakeTargets(missing = []) {
  const repos = {};
  const calls = [];
  let next = 100;
  const gh = (method, path, body) => {
    calls.push({ method, path, body });
    const m = /^repos\/[^/]+\/([^/]+)(\/rulesets(?:\/(\d+))?)?$/.exec(path);
    if (!m || missing.includes(m[1])) return { status: 404, json: null, err: "gh: Not Found (HTTP 404)" };
    const list = (repos[m[1]] ??= [{ id: 1, name: "someone-else", source_type: "Repository", target: "branch", rules: [] }]);
    if (!m[2]) return { status: 200, json: { private: true } };
    if (!m[3] && method === "GET") return { status: 200, json: list.map(({ id, name }) => ({ id, name, source_type: "Repository" })) };
    if (!m[3] && method === "POST") { list.push({ id: next++, source_type: "Repository", ...structuredClone(body) }); return { status: 200, json: list.at(-1) }; }
    const i = list.findIndex((r) => r.id === Number(m[3]));
    if (method === "GET") return { status: 200, json: list[i] };
    if (method === "PUT") { list[i] = { id: list[i].id, source_type: "Repository", ...structuredClone(body) }; return { status: 200, json: list[i] }; }
    return { status: 404, json: null, err: `gh: ${method} ${path}` };
  };
  return { repos, calls, gh };
}

test("target rulesets: per-repo path lists, the publishing App only on skills-tag-create, admins never on tags-immutable", () => {
  const spec = render(JSON.parse(readFileSync(join(ROOT, "infra/rulesets.json"), "utf8")), ACCOUNT);
  const it = targetRulesets(spec, "dept-it");
  const ecom = targetRulesets(spec, "dept-mkt-ecom");
  const push = (rs) => rs.find((r) => r.name === "sf-push-paths").rules[0].parameters;
  assert.ok(push(it).restricted_file_paths.includes("programs/**/*"));
  assert.ok(push(ecom).restricted_file_paths.includes("*/programs/**/*") && push(ecom).restricted_file_paths.includes("agents/**/*"));
  for (const rs of [it, ecom]) {
    assert.ok(push(rs).restricted_file_paths.includes("assignments.conf"));
    assert.deepEqual(push(rs).ignored_file_paths, ["*/programs/auto-*/**/*"]);
    const app = rs.filter((r) => r.bypass_actors.some((b) => b.actor_type === "Integration"));
    assert.deepEqual(app.map((r) => r.name), ["skills-tag-create"]);
    assert.equal(app[0].bypass_actors.find((b) => b.actor_type === "Integration").actor_id, Number(ACCOUNT.github.publishAppId));
    assert.deepEqual(rs.find((r) => r.name === "tags-immutable").bypass_actors, []);
    assert.deepEqual(rs.find((r) => r.name === "tags-other-create").conditions.ref_name.exclude, ["refs/tags/skills/v*"]);
  }
  assert.throws(() => targetRulesets({ ...spec, repos: { x: "nope" } }, "x"), /names no pathSet/);
});

test("targets: only with --only; dry run writes nothing, the real run creates, a second run changes nothing, other rulesets stay", async () => {
  const g = fakeTargets();
  // One ruleset names the publishing App: on a repository still waiting for the Apps it is the user's step, not a write.
  const waiting = waitingRepos(JSON.parse(readFileSync(join(ROOT, "config/factory.json"), "utf8")));
  const code = waiting.size ? 3 : 0;
  const plain = await go(["--only", "github"], { g: fakeGh(), env: {} });
  assert.doesNotMatch(plain.out, /targets/);
  const dry = await go(["--dry-run", "--only", "targets"], { g, env: {} });
  assert.equal(dry.code, code);
  assert.equal(g.calls.filter((c) => c.method !== "GET").length, 0);
  assert.match(dry.out, /\+ dept-mkt-social ruleset tags-immutable: would create/);
  const real = await go(["--only", "targets"], { g, env: {} });
  assert.equal(real.code, code);
  assert.match(real.out, new RegExp(`${40 - waiting.size} change\\(s\\) made, ${waiting.size} user step`));
  for (const repo of waiting) {
    assert.match(real.out, new RegExp(`USER: ${repo} ruleset skills-tag-create: install the publishing App`));
    assert.ok(!g.repos[repo].some((r) => r.name === "skills-tag-create"));
  }
  assert.deepEqual(g.repos["dept-it"].map((r) => r.name).sort(),
    ["default-branch-protect", "sf-push-paths", "skills-tag-create", "someone-else", "tags-immutable", "tags-other-create"]);
  const again = await go(["--only", "targets"], { g, env: {} });
  assert.match(again.out, /0 change\(s\) made/);
  // A ruleset changed by hand is put back with PUT; "someone-else" is never written.
  g.repos["dept-hr-admin"].find((r) => r.name === "tags-immutable").bypass_actors = [{ actor_type: "RepositoryRole", actor_id: 5, bypass_mode: "always" }];
  const fix = await go(["--only", "targets"], { g, env: {} });
  assert.match(fix.out, /~ dept-hr-admin ruleset tags-immutable/);
  assert.ok(g.calls.every((c) => c.method === "GET" || !/\/rulesets\/1$/.test(c.path)));
  const gone = await go(["--dry-run", "--only", "targets"], { g: fakeTargets(["dept-production"]), env: {} });
  assert.equal(gone.code, 3);
  assert.match(gone.out, /USER: create DElements-Lab\/dept-production/);
});
