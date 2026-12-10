#!/usr/bin/env node
// Step `prepare` of the Harness Cloud pipelines (SKILL-FACTORY.md §5.1): the GitHub App's private key becomes an
// installation token limited to the repositories and permissions this run needs, valid for one hour. The key comes from
// an environment variable (a Harness secret); the token goes to a file only this user can read, for the next steps.
// Neither the key, the JWT nor the token is ever printed.
// Usage: node bin/app-token.mjs --app-id <id> --owner <org> --repos <a,b> --permissions <contents:write,...>
//          [--key-env SF_APP_KEY] --out <file>
//   The key in $SF_APP_KEY: the PEM file as is, or base64 of it.
import { createPrivateKey, sign } from "node:crypto";
import { closeSync, fchmodSync, mkdirSync, openSync, realpathSync, writeSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const API = "https://api.github.com";
const APP_ID_RE = /^(\d{1,12}|Iv[A-Za-z0-9.]{8,40})$/; // app id or client id: both are accepted as `iss`
const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/; // GitHub account names: no dots, so no "/orgs/../"
const NAME_RE = /^[A-Za-z0-9_.-]{1,100}$/;
const PERMISSION_RE = /^[a-z_]{1,64}$/;
const LEVELS = new Set(["read", "write", "admin"]);
// GitHub documents the ghs_ prefix, not a fixed length or alphabet (installation tokens grew past 255 characters):
// printable ASCII without spaces is all a header and a token file need.
const TOKEN_RE = /^ghs_[\x21-\x7e]{20,2048}$/;
/** Why a reply's token is refused, without any of its characters: length and the classes of character it holds. */
export function tokenShape(t) {
  if (typeof t !== "string") return `no token (${t === undefined ? "absent" : typeof t})`;
  const odd = [...new Set([...t].filter((c) => !/[A-Za-z0-9_]/.test(c)).map((c) => (/[\x21-\x7e]/.test(c) ? c : `U+${c.codePointAt(0).toString(16).padStart(4, "0")}`)))];
  return `token of ${t.length} characters, prefix ${/^gh[a-z]_/.test(t) ? t.slice(0, 4) : "other"}, other characters: ${odd.join(" ") || "none"}`;
}
const b64url = (s) => Buffer.from(s).toString("base64url");

/** The App's private key from a secret: PEM text, PEM with escaped newlines, or base64 of the PEM. */
export function readAppKey(raw) {
  let text = String(raw ?? "").trim();
  if (!text) throw new Error("app key: empty");
  if (!text.includes("-----BEGIN")) text = Buffer.from(text, "base64").toString("utf8");
  text = text.replace(/\\n/g, "\n");
  let key;
  try {
    key = createPrivateKey(text);
  } catch {
    throw new Error("app key: not a PEM private key"); // the parser's message can quote the input
  }
  if (key.asymmetricKeyType !== "rsa") throw new Error("app key: GitHub App keys are RSA");
  return key;
}

/** RS256 JWT that authenticates as the App for 10 minutes (60 s back-dated for clock drift, GitHub's own advice). */
export function appJwt(appId, key, now = Math.floor(Date.now() / 1000)) {
  if (!APP_ID_RE.test(String(appId))) throw new Error("app id: digits or a client id");
  const data = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: String(appId) }))}`;
  return `${data}.${sign("sha256", Buffer.from(data), key).toString("base64url")}`;
}

/** "contents:write,pull_requests:read" → { contents: "write", pull_requests: "read" } */
export function parsePermissions(text) {
  const out = {};
  for (const part of String(text ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const [name, level, extra] = part.split(":");
    if (extra !== undefined || !PERMISSION_RE.test(name ?? "") || !LEVELS.has(level)) throw new Error(`permission ${part}: name:read|write|admin`);
    if (Object.hasOwn(out, name)) throw new Error(`permission ${name} given twice`);
    out[name] = level;
  }
  if (!Object.keys(out).length) throw new Error("permissions: at least one");
  return out;
}

/**
 * Token of the App's installation on `owner`, limited to `repositories` and `permissions`. What GitHub grants is
 * checked against what was asked: more (another repository, a wider permission) is refused, not passed on.
 * @param {{ appId: string, privateKey: import("node:crypto").KeyObject, owner: string, repositories: string[],
 *   permissions: Record<string, string>, fetch?: typeof fetch, now?: number, api?: string }} o
 */
export async function installationToken(o) {
  if (!OWNER_RE.test(o.owner ?? "")) throw new Error("owner: an organisation name");
  const repos = o.repositories ?? [];
  if (!repos.length || repos.length > 500 || !repos.every((r) => NAME_RE.test(r) && r !== "." && r !== "..") || new Set(repos).size !== repos.length) {
    throw new Error("repositories: 1-500 distinct names, without the owner");
  }
  for (const [name, level] of Object.entries(o.permissions ?? {})) {
    if (!PERMISSION_RE.test(name) || !LEVELS.has(level)) throw new Error(`permission ${name}: read, write or admin`);
  }
  if (!Object.keys(o.permissions ?? {}).length) throw new Error("permissions: at least one");
  const jwt = appJwt(o.appId, o.privateKey, o.now);
  const doFetch = o.fetch ?? globalThis.fetch;
  const api = o.api ?? API;

  async function call(method, path, body) {
    let res;
    let text;
    try {
      res = await doFetch(`${api}${path}`, { method, redirect: "error", signal: AbortSignal.timeout(30_000),
        headers: { Authorization: `Bearer ${jwt}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "skill-factory-prepare", ...(body ? { "Content-Type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}) });
      text = await res.text();
    } catch (err) {
      throw new Error(`GitHub ${method} ${path}: ${String(err?.message ?? err).split(jwt).join("[jwt]").slice(0, 200)}`);
    }
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    if (!res.ok) throw new Error(`GitHub ${method} ${path}: HTTP ${res.status} ${String(json?.message ?? "").slice(0, 200)}`);
    if (json === null || typeof json !== "object") throw new Error(`GitHub ${method} ${path}: no JSON in the reply`);
    return json;
  }

  const installation = await call("GET", `/orgs/${o.owner}/installation`);
  if (!Number.isSafeInteger(installation.id) || installation.id <= 0) throw new Error(`no App installation on ${o.owner}`);
  const r = await call("POST", `/app/installations/${installation.id}/access_tokens`, { repositories: repos, permissions: o.permissions });
  const granted = r.permissions ?? {};
  const names = Array.isArray(r.repositories) ? r.repositories.map((x) => x?.name) : [];
  const refuse = async (why) => {
    // A token wider than asked lives for an hour on GitHub's side: revoke it before failing, and when that fails say so,
    // so whoever reads the log knows a wider token is still valid.
    let failed = "";
    try {
      const res = await doFetch(`${api}/installation/token`, { method: "DELETE", redirect: "error", signal: AbortSignal.timeout(30_000),
        headers: { Authorization: `Bearer ${r.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "skill-factory-prepare" } });
      if (!res.ok) failed = `HTTP ${res.status}`;
    } catch (err) {
      failed = String(err?.message ?? err).split(r.token).join("[token]").slice(0, 200);
    }
    throw new Error(failed ? `${why}; revoking that token failed (${failed}), it stays valid until ${String(r.expires_at ?? "it expires").slice(0, 40)}` : why);
  };
  if (typeof r.token !== "string") throw new Error(`GitHub returned no installation token: ${tokenShape(r.token)}`);
  if (!TOKEN_RE.test(r.token)) {
    // A string that is not a token as expected: revoke it all the same (only when it can go in a header), then fail.
    if (/^[\x21-\x7e]+$/.test(r.token)) await refuse(`GitHub returned an unexpected installation token: ${tokenShape(r.token)}`);
    throw new Error(`GitHub returned an unexpected installation token: ${tokenShape(r.token)}`);
  }
  if (r.repository_selection !== "selected") await refuse(`repository_selection: asked selected, granted ${String(r.repository_selection ?? "none").slice(0, 40)}`);
  for (const [name, level] of Object.entries(o.permissions)) {
    if (granted[name] !== level) await refuse(`permission ${name}: asked ${level}, granted ${granted[name] ?? "none"}`);
  }
  for (const [name, level] of Object.entries(granted)) {
    // GitHub adds metadata:read to every token; anything else not asked for means the request was not honoured.
    if (!Object.hasOwn(o.permissions, name) && !(name === "metadata" && level === "read")) await refuse(`permission ${name}: granted ${level}, not asked`);
  }
  if (names.length !== repos.length || !repos.every((n) => names.includes(n))) {
    await refuse(`repositories: asked ${repos.join(",")}, granted ${names.join(",") || r.repository_selection || "none"}`);
  }
  return { token: r.token, expiresAt: String(r.expires_at ?? ""), installationId: installation.id, permissions: granted, repositories: names };
}

/** Write the token readable by this user only (0600, its folder 0700 when created here). */
export function writeTokenFile(path, token) {
  mkdirSync(dirname(resolve(path)), { recursive: true, mode: 0o700 });
  const fd = openSync(path, "w", 0o600);
  try {
    fchmodSync(fd, 0o600); // an existing file keeps its old mode through open()
    writeSync(fd, `${token}\n`);
  } finally {
    closeSync(fd);
  }
}

async function main() {
  let values;
  try {
    ({ values } = parseArgs({ strict: true, options: {
      "app-id": { type: "string" }, owner: { type: "string" }, repos: { type: "string" },
      permissions: { type: "string" }, "key-env": { type: "string", default: "SF_APP_KEY" }, out: { type: "string" } } }));
    for (const k of ["app-id", "owner", "repos", "permissions", "out"]) if (!values[k]) throw new Error(`--${k} is required`);
  } catch (err) {
    console.error(`ERROR ${err.message}\nusage: app-token.mjs --app-id <id> --owner <org> --repos <a,b> --permissions <name:level,...> [--key-env VAR] --out <file>`);
    process.exit(2);
  }
  try {
    if (!/^[A-Z_][A-Z0-9_]{0,63}$/.test(values["key-env"])) throw new Error("--key-env: an environment variable name");
    const privateKey = readAppKey(process.env[values["key-env"]]);
    const repositories = values.repos.split(",").map((s) => s.trim()).filter(Boolean);
    const t = await installationToken({ appId: values["app-id"], privateKey, owner: values.owner, repositories,
      permissions: parsePermissions(values.permissions) });
    writeTokenFile(values.out, t.token);
    const perms = Object.entries(t.permissions).map(([k, v]) => `${k}:${v}`).join(",");
    console.log(`token for ${values.owner}/{${t.repositories.join(",")}} (${perms}) until ${t.expiresAt} -> ${values.out}`);
  } catch (err) {
    console.error(`ERROR ${err.message}`);
    process.exit(1);
  }
}

// Run as a script, also through a symlinked path (the ESM loader resolves links in import.meta.url).
const invoked = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (invoked) await main();
