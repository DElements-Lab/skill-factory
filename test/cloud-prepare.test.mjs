// Harness Cloud pieces without a network: the App token exchange of step `prepare` (fetch is a fake) and the CI YAML.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { appJwt, installationToken, parsePermissions, readAppKey, writeTokenFile } from "../bin/app-token.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { privateKey: PEM, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs1", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const TOKEN = `ghs_${"A1b2".repeat(9)}`;
const NOW = 1_800_000_000;
const json = (status, body) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
const decode = (part) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

test("App JWT: RS256 over header.payload, 10 minutes, back-dated 60 s, the App as issuer", () => {
  const jwt = appJwt("123456", readAppKey(PEM), NOW);
  const [h, p, s] = jwt.split(".");
  assert.deepEqual(decode(h), { alg: "RS256", typ: "JWT" });
  assert.deepEqual(decode(p), { iat: NOW - 60, exp: NOW + 540, iss: "123456" });
  assert.ok(verify("sha256", Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s, "base64url")));
  assert.throws(() => appJwt("12; rm", readAppKey(PEM), NOW), /app id/);
});

test("App key from a secret: PEM, PEM with escaped newlines, base64 of the PEM; nothing else, and never echoed", () => {
  for (const raw of [PEM, PEM.replace(/\n/g, "\\n"), Buffer.from(PEM).toString("base64")]) {
    assert.equal(readAppKey(raw).asymmetricKeyType, "rsa");
  }
  assert.throws(() => readAppKey(""), /empty/);
  assert.throws(() => readAppKey("-----BEGIN PRIVATE KEY-----\nnot-a-key\n-----END PRIVATE KEY-----"), (err) => err.message === "app key: not a PEM private key");
  const ec = generateKeyPairSync("ec", { namedCurve: "P-256", privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  assert.throws(() => readAppKey(ec.privateKey), /RSA/);
});

test("permissions: name:level pairs, each once", () => {
  assert.deepEqual(parsePermissions("contents:write, pull_requests:read"), { contents: "write", pull_requests: "read" });
  assert.throws(() => parsePermissions("contents:write,contents:read"), /twice/);
  assert.throws(() => parsePermissions("contents:all"), /name:read/);
  assert.throws(() => parsePermissions(""), /at least one/);
});

/** A fake GitHub: the installation lookup, then the token, as `grant` says. */
function github(grant = {}) {
  const requests = [];
  const fetch = async (url, init) => {
    requests.push({ url, method: init.method, headers: init.headers, redirect: init.redirect, body: init.body ? JSON.parse(init.body) : undefined });
    if (url.endsWith("/installation")) return grant.installation ?? json(200, { id: 42 });
    if (init.method === "DELETE") return grant.revoke ? grant.revoke() : { ok: true, status: 204, text: async () => "" };
    const asked = JSON.parse(init.body);
    return json(201, { token: grant.token ?? TOKEN, expires_at: "2027-01-15T03:00:00Z", repository_selection: Object.hasOwn(grant, "repository_selection") ? grant.repository_selection : "selected",
      permissions: grant.permissions ?? { ...asked.permissions, metadata: "read" },
      repositories: (grant.repositories ?? asked.repositories).map((name) => ({ name })) });
  };
  return { fetch, requests };
}
const exchange = (fetch, extra = {}) => installationToken({ appId: "123456", privateKey: readAppKey(PEM), owner: "DElements-Lab",
  repositories: ["skill-factory", "dept-it"], permissions: { contents: "write", pull_requests: "write" }, fetch, now: NOW, ...extra });

test("installation token: the org's installation, then a token limited to the asked repositories and permissions", async () => {
  const { fetch, requests } = github();
  const t = await exchange(fetch);
  assert.deepEqual([t.token, t.installationId, t.expiresAt, t.repositories], [TOKEN, 42, "2027-01-15T03:00:00Z", ["skill-factory", "dept-it"]]);
  assert.deepEqual(requests.map((r) => [r.method, r.url]), [
    ["GET", "https://api.github.com/orgs/DElements-Lab/installation"],
    ["POST", "https://api.github.com/app/installations/42/access_tokens"],
  ]);
  assert.deepEqual(requests[1].body, { repositories: ["skill-factory", "dept-it"], permissions: { contents: "write", pull_requests: "write" } });
  for (const r of requests) {
    assert.equal(r.redirect, "error");
    assert.equal(r.headers.Accept, "application/vnd.github+json");
    assert.equal(r.headers["X-GitHub-Api-Version"], "2022-11-28");
    const [h, p, s] = r.headers.Authorization.replace(/^Bearer /, "").split(".");
    assert.ok(verify("sha256", Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s, "base64url")), "signed by the App key");
  }
});

test("installation token: more than asked is refused, not passed on; a missing installation says so", async () => {
  const wide = github({ permissions: { contents: "write", pull_requests: "write", administration: "write" } });
  await assert.rejects(exchange(wide.fetch), /administration: granted write, not asked/);
  // The wider token is revoked with itself before the run fails.
  assert.deepEqual(wide.requests.map((r) => r.method), ["GET", "POST", "DELETE"]);
  assert.deepEqual([wide.requests[2].url, wide.requests[2].headers.Authorization], ["https://api.github.com/installation/token", `Bearer ${TOKEN}`]);
  await assert.rejects(exchange(github({ permissions: { contents: "read", pull_requests: "write" } }).fetch), /contents: asked write, granted read/);
  await assert.rejects(exchange(github({ repositories: ["skill-factory", "dept-it", "dept-hr"] }).fetch), /repositories: asked/);
  await assert.rejects(exchange(github({ repository_selection: "all" }).fetch), /repository_selection: asked selected, granted all/);
  await assert.rejects(exchange(github({ repository_selection: undefined }).fetch), /repository_selection: asked selected, granted none/);
  await assert.rejects(exchange(github({ installation: json(404, { message: "Not Found" }) }).fetch), /installation: HTTP 404 Not Found/);
  const reply = (token) => async (url, init) => (url.endsWith("/installation") ? json(200, { id: 42 })
    : init.method === "DELETE" ? json(204, {}) : json(201, { token, repository_selection: "selected" }));
  await assert.rejects(exchange(reply(undefined)), /no installation token: no token \(absent\)/);
  // An odd token is refused and revoked; the error tells its shape, never its characters.
  const odd = `xyz_${"Q".repeat(30)}-.`;
  const seen = [];
  await assert.rejects(exchange(async (u, i) => { seen.push(i.method); return reply(odd)(u, i); }),
    (err) => /unexpected installation token: token of 36 characters, prefix other, other characters: - \./.test(err.message) && !err.message.includes("QQQQ"));
  assert.deepEqual(seen, ["GET", "POST", "DELETE"]);
  // A longer token in the ghs_ form, with characters beyond [A-Za-z0-9_], is a token.
  const long = github({ token: `ghs_${"a1-B.".repeat(100)}` });
  assert.equal((await exchange(long.fetch)).token.length, 504);
  const { fetch, requests } = github();
  await assert.rejects(exchange(fetch, { repositories: ["owner/repo"] }), /without the owner/);
  await assert.rejects(exchange(fetch, { repositories: [".."] }), /without the owner/);
  await assert.rejects(exchange(fetch, { owner: ".." }), /owner/);
  await assert.rejects(exchange(fetch, { permissions: {} }), /at least one/);
  assert.equal(requests.length, 0, "bad input never reaches GitHub");
});

test("installation token: a revoke that fails is reported with the refusal, without the token", async () => {
  const wide = { permissions: { contents: "write", pull_requests: "write", administration: "write" } };
  await assert.rejects(exchange(github({ ...wide, revoke: () => json(403, { message: "Forbidden" }) }).fetch),
    (err) => /administration: granted write, not asked; revoking that token failed \(HTTP 403\), it stays valid until 2027-01-15T03:00:00Z/.test(err.message));
  await assert.rejects(exchange(github({ ...wide, revoke: () => { throw new Error(`socket closed for ${TOKEN}`); } }).fetch),
    (err) => /revoking that token failed \(socket closed for \[token\]\)/.test(err.message) && !err.message.includes(TOKEN));
});

test("token file: the token and a newline, readable by this user only (modes checked on POSIX)", () => {
  const file = join(mkdtempSync(join(tmpdir(), "sf-token-")), "run", "gh-token");
  writeTokenFile(file, "old-and-longer-content-than-the-token-itself-xxxxxxxxxxxxxxxxxxxxxxxxxxx");
  writeTokenFile(file, TOKEN);
  assert.equal(readFileSync(file, "utf8"), `${TOKEN}\n`);
  if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
});

test("app-token CLI: usage errors exit 2, a missing key exits 1 before any request, and nothing secret is printed", () => {
  const run = (env, ...args) => spawnSync(process.execPath, [join(ROOT, "bin/app-token.mjs"), ...args], { encoding: "utf8", env: { ...process.env, ...env } });
  const out = join(mkdtempSync(join(tmpdir(), "sf-cli-")), "t");
  assert.equal(run({}, "--owner", "DElements-Lab").status, 2);
  const args = ["--app-id", "123456", "--owner", "DElements-Lab", "--repos", "skill-factory", "--permissions", "contents:write", "--key-env", "SF_TEST_APP_KEY", "--out", out];
  const missing = run({ SF_TEST_APP_KEY: "" }, ...args);
  assert.deepEqual([missing.status, missing.stderr.trim()], [1, "ERROR app key: empty"]);
  const bad = run({ SF_TEST_APP_KEY: "c2VjcmV0LXZhbHVl" }, ...args);
  assert.equal(bad.status, 1);
  assert.ok(!bad.stderr.includes("c2VjcmV0LXZhbHVl") && !bad.stderr.includes("secret-value"));
});

test("sf_ci.yaml: flat in .harness, tests on a digest-pinned Node image in Harness Cloud, no secret", () => {
  const harness = join(ROOT, ".harness");
  assert.ok(readdirSync(harness, { withFileTypes: true }).every((e) => e.isFile()), ".harness has no subfolder");
  const yaml = readFileSync(join(harness, "sf_ci.yaml"), "utf8");
  assert.doesNotMatch(yaml, /<\+secrets/);
  assert.match(yaml, /^\s+identifier: sf_ci$/m);
  assert.match(yaml, /^\s+projectIdentifier: skill_factory$/m);
  assert.match(yaml, /^\s+orgIdentifier: TL_Delements$/m);
  assert.match(yaml, /^\s+cloneCodebase: true$/m);
  assert.match(yaml, /^\s+type: Cloud$/m);
  assert.match(yaml, /^\s+connectorRef: dockerhub_anon_sf$/m);
  assert.match(yaml, /^\s+image: node:24-bookworm@sha256:[0-9a-f]{64}$/m);
  // The pull request's code runs with an emptied environment and without the clone step's credentials.
  // As user node, not root: the tests cannot read this shell's environment in /proc, and the run stops if they could.
  assert.match(yaml, /^\s+setpriv --reuid=node --regid=node --init-groups --no-new-privs env -i PATH="\$PATH" HOME="\$home" LANG=C\.UTF-8 node --test$/m);
  assert.match(yaml, /^\s+chown node:node "\$home"$/m);
  // The check stops the run only under set -e, and only if it runs after the clean-up and before the tests.
  assert.match(yaml, /command: \|-\n\s+set -e$/m);
  const at = (s) => yaml.indexOf(s);
  assert.ok(at('rm -f "$HOME/.netrc"') < at('chown node:node "$home"') && at('chown node:node "$home"') < at("/proc/$1/environ")
    && at("/proc/$1/environ") < at("node --test"), "clean-up, then the /proc check, then the tests");
  assert.match(yaml, /^\s+setpriv --reuid=node --regid=node --init-groups --no-new-privs env -i PATH="\$PATH" sh -c 'if cat "\/proc\/\$1\/environ" >\/dev\/null 2>&1; then echo "step environ as user node: readable"; exit 1; fi; echo "step environ as user node: denied"' sh "\$\$"$/m);
  // Names only: awk never prints a value, where env | cut printed the continuation lines of multi-line values.
  assert.match(yaml, /^\s+awk 'BEGIN\{for\(k in ENVIRON\) print k\}' \| grep -Ei 'netrc\|token\|pass\|secret\|auth' \|\| true$/m);
  assert.doesNotMatch(yaml, /env \| cut|extraheader' \| cut/);
  assert.match(yaml, /^\s+git config --name-only --get-regexp 'http\\\..\*extraheader' \|\| true$/m);
  assert.match(yaml, /^\s+rm -f "\$HOME\/\.netrc"$/m);
  assert.match(yaml, /^\s+git config --local --unset-all 'http\.https:\/\/github\.com\/\.extraheader' \|\| true$/m);
  assert.equal(yaml.match(/node --test/g).length, 1, "node --test once, as user node under env -i");
  assert.doesNotMatch(yaml, /\t/, "YAML takes no tabs");
});

test("sf_nightly.yaml: pause step first, every later step skipped when sf_pause is true, dry only", () => {
  const yaml = readFileSync(join(ROOT, ".harness", "sf_nightly.yaml"), "utf8");
  const ids = [...yaml.matchAll(/^\s{18}identifier: (\w+)$/gm)].map((m) => m[1]);
  assert.equal(ids[0], "pause", "pause is the first step");
  assert.ok(ids.length > 1);
  // S-5: the pause step reads the project variable and never fails, so a paused run ends green.
  const pause = yaml.slice(yaml.indexOf("identifier: pause"), yaml.indexOf(`identifier: ${ids[1]}`));
  assert.match(pause, /^\s+SF_PAUSE: <\+variable\.sf_pause>$/m);
  assert.doesNotMatch(pause, /exit 1|<\+secrets|when:/);
  assert.equal(yaml.match(/^\s+condition: <\+variable\.sf_pause> != "true"$/gm)?.length, ids.length - 1, "one skip condition per later step");
  assert.equal(yaml.match(/^\s+stageStatus: Success$/gm)?.length, ids.length - 1);
  // Before G5 nothing is pushed or recorded.
  assert.doesNotMatch(yaml, /^\s+node .*--(publish|record)\b/m);
  assert.doesNotMatch(yaml, /\t/, "YAML takes no tabs");
});
