// Read one Drive file live with a service account. Nothing is kept on disk: the library changes often, so every run
// reads the current version. The JWT is signed with node:crypto; the access token lives only in memory and never
// appears in an error message or a log.
import { createHash, createSign } from "node:crypto";
import { readFileSync } from "node:fs";

const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";
const TOKEN_URI_RE = /^https:\/\/oauth2\.googleapis\.com\/token$/;
const FILE_ID_RE = /^[A-Za-z0-9_-]{10,128}$/;
const DRIVE_FILES = "https://www.googleapis.com/drive/v3/files";
const JWT_LIFETIME_SEC = 3600;

const b64url = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");

/** @returns {{ email: string, privateKey: string, tokenUri: string }} */
export function loadServiceAccount(path) {
  let k;
  try {
    k = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    // JSON errors quote the text around the problem, which here would be part of the private key.
    throw new Error(`${path}: ${err.code === "ENOENT" ? "not found" : "not a readable JSON key file"}`);
  }
  if (k?.type !== "service_account" || typeof k.client_email !== "string" || typeof k.private_key !== "string") {
    throw new Error(`${path}: not a service account key`);
  }
  // The key file chooses where the signed assertion goes, so only Google's token endpoint is accepted.
  const tokenUri = k.token_uri ?? DEFAULT_TOKEN_URI;
  if (!TOKEN_URI_RE.test(tokenUri)) throw new Error(`${path}: unexpected token_uri`);
  return { email: k.client_email, privateKey: k.private_key, tokenUri };
}

/** RS256 JWT for the OAuth 2.0 JWT bearer grant (RFC 7523). */
export function signedAssertion(key, scope, nowSec) {
  const head = b64url({ alg: "RS256", typ: "JWT" });
  const claims = b64url({ iss: key.email, scope, aud: key.tokenUri, iat: nowSec, exp: nowSec + JWT_LIFETIME_SEC });
  const signature = createSign("RSA-SHA256").update(`${head}.${claims}`).sign(key.privateKey).toString("base64url");
  return `${head}.${claims}.${signature}`;
}

/** fetch that throws "<what>: HTTP <status> <Google's reason>" on a non-2xx reply; the request itself is never echoed. */
async function call(fetchFn, url, init, timeoutMs, what) {
  const res = await fetchFn(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  if (res.ok) return res;
  let reason;
  try {
    const body = await res.json();
    reason = body.error?.message ?? body.error_description ?? body.error;
  } catch {
    reason = "(reply is not JSON)";
  }
  throw new Error(`${what}: HTTP ${res.status} ${String(reason ?? "").slice(0, 160)}`.trim());
}

/** Body as a Buffer, refusing to read past maxBytes. */
async function readCapped(res, maxBytes, what) {
  const chunks = [];
  let total = 0;
  for await (const chunk of res.body) {
    total += chunk.length;
    if (total > maxBytes) throw new Error(`${what}: more than ${maxBytes} bytes`);
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/**
 * @param {{ fileId: string, keyFile: string, scope: string, maxBytes: number, timeoutMs: number,
 *   fetchFn?: typeof fetch, now?: () => number }} p
 * @returns {Promise<{ meta: { id: string, name: string, size: number, modifiedTime: string, md5: string }, text: string }>}
 */
export async function readDriveFile({ fileId, keyFile, scope, maxBytes, timeoutMs, fetchFn = fetch, now = Date.now }) {
  if (!FILE_ID_RE.test(fileId)) throw new Error("drive: bad file id");
  const key = loadServiceAccount(keyFile);
  const assertion = signedAssertion(key, scope, Math.floor(now() / 1000));
  const tokenReply = await call(fetchFn, key.tokenUri, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString(),
  }, timeoutMs, "drive token");
  const token = (await tokenReply.json())?.access_token;
  if (typeof token !== "string" || !token) throw new Error("drive token: reply has no access_token");
  const headers = { authorization: `Bearer ${token}` };

  // supportsAllDrives: the library lives in a Shared Drive.
  const base = `${DRIVE_FILES}/${fileId}?supportsAllDrives=true`;
  const meta = await (await call(fetchFn, `${base}&fields=id,name,size,modifiedTime,md5Checksum`, { headers }, timeoutMs, "drive metadata")).json();
  const size = Number(meta.size);
  if (!(size <= maxBytes)) throw new Error(`drive: file is ${meta.size} bytes, limit ${maxBytes}`);
  const body = await readCapped(await call(fetchFn, `${base}&alt=media`, { headers }, timeoutMs, "drive download"), maxBytes, "drive download");
  // A file saved while it was being read would mix two versions; the checksum catches that and a cut-off read.
  const md5 = createHash("md5").update(body).digest("hex");
  if (meta.md5Checksum && md5 !== meta.md5Checksum) throw new Error("drive: content does not match its checksum (file changed while reading?)");
  return { meta: { id: meta.id, name: meta.name, size, modifiedTime: meta.modifiedTime, md5 }, text: body.toString("utf8") };
}
