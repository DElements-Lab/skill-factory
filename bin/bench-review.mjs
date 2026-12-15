#!/usr/bin/env node
// Bench (t38638e, bai 1), branch feat/sf-rv-bench only, never merged: the reviewer prompt of bin/factory.mjs built for
// three skills released 10/12, sent to candidate reviewer settings, three calls of an arm at once. Prints per call:
// seconds, prompt/completion/reasoning tokens, verdict, USD. Stops starting arms once the spend would pass CAP_USD.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildReviewPrompt, parseReview } from "../lib/review.mjs";
import { loadVocab } from "../lib/graph.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(readFileSync(join(ROOT, "config/factory.json"), "utf8"));
const targets = Object.keys(config.targets);
const vocab = loadVocab();
const template = readFileSync(join(ROOT, config.prompts.reviewer), "utf8");
const key = String(process.env.SF_MODEL_KEY ?? "").trim();
if (!key) throw new Error("SF_MODEL_KEY missing");
const CAP_USD = 0.27;
const TIMEOUT_MS = 290_000;
const PRICES = { "gemini-4-neon": [3, 15], "gemini-4-hydrogen": [1.5, 7.5] };
const dir = join(ROOT, "bench/skills");
const skills = readdirSync(dir).filter((f) => f.endsWith(".md")).sort().map((f) => ({ name: f.replace(/\.md$/, ""), text: readFileSync(join(dir, f), "utf8") }));
const prompts = skills.map((s) => ({ name: s.name, prompt: buildReviewPrompt(template, [{ name: s.name, route: "needs-ai", text: s.text, files: [], similar: [], neighbours: [] }],
  targets, config.departments, vocab).prompt }));
for (const p of prompts) console.log(`prompt ${p.name}: ${p.prompt.length} chars`);

const ARMS = [
  { id: "neon-medium-x3", model: "gemini-4-neon", effort: "medium" },
  { id: "neon-low-x3", model: "gemini-4-neon", effort: "low" },
  { id: "hydrogen-medium-x3", model: "gemini-4-hydrogen", effort: "medium" },
];

async function one(arm, p) {
  const t0 = Date.now();
  const r = { arm: arm.id, skill: p.name };
  try {
    const res = await fetch(config.models.endpoint, { method: "POST", signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: arm.model, reasoning_effort: arm.effort, messages: [{ role: "user", content: p.prompt }] }) });
    const json = await res.json().catch(() => null);
    r.s = Math.round((Date.now() - t0) / 100) / 10;
    r.http = res.status;
    const u = json?.usage ?? {};
    r.in = u.prompt_tokens ?? 0;
    r.out = u.completion_tokens ?? 0;
    r.think = u.completion_tokens_details?.reasoning_tokens ?? null;
    r.total = u.total_tokens ?? null;
    const billedOut = Math.max(r.out, (r.total ?? 0) - r.in);
    const [pin, pout] = PRICES[arm.model];
    r.usd = Math.round(((r.in * pin + billedOut * pout) / 1e6) * 10000) / 10000;
    r.finish = json?.choices?.[0]?.finish_reason ?? null;
    const text = json?.choices?.[0]?.message?.content ?? "";
    const v = parseReview(String(text), [p.name], targets).get(p.name);
    r.verdict = v.missing ? "none" : v.pass ? "pass" : "fail";
    r.target = v.target;
    if (!res.ok) r.error = JSON.stringify(json).slice(0, 200);
  } catch (err) {
    r.s = Math.round((Date.now() - t0) / 100) / 10;
    r.error = String(err?.message ?? err).slice(0, 160);
    r.usd = 0;
  }
  console.log(`call ${JSON.stringify(r)}`);
  return r;
}

let spent = 0;
let lastArmUsd = 0;
const all = [];
for (const arm of ARMS) {
  const [pin] = PRICES[arm.model];
  const est = lastArmUsd ? lastArmUsd * (pin / 3) : 0.15;
  if (spent + est > CAP_USD) {
    console.log(`skip ${arm.id}: spent ${spent.toFixed(4)} + estimate ${est.toFixed(4)} > cap ${CAP_USD}`);
    continue;
  }
  const t0 = Date.now();
  const rs = await Promise.all(prompts.map((p) => one(arm, p)));
  const armUsd = rs.reduce((s, r) => s + (r.usd ?? 0), 0);
  // A neon arm's cost is the estimate for the next neon arm; hydrogen is half.
  if (arm.model === "gemini-4-neon") lastArmUsd = armUsd;
  spent += armUsd;
  all.push(...rs);
  console.log(`arm ${arm.id}: wall ${Math.round((Date.now() - t0) / 1000)} s, usd ${armUsd.toFixed(4)}, spent ${spent.toFixed(4)}`);
}
console.log(`summary ${JSON.stringify({ spent: Math.round(spent * 10000) / 10000, calls: all.length })}`);
