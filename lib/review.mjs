// Layer 4: one adversarial review turn for a batch of skills (an agent without tools), plus the AI route
// for skills the routing table could not place. The review text is model output: it is parsed strictly, and anything
// missing, malformed or uncertain counts as a refusal.
import { randomBytes } from "node:crypto";

const MAX_REASONS = 3;
const MAX_REASON = 160;

/**
 * @param {string} template prompts/reviewer.md
 * @param {{ name: string, route: string, text: string, files?: { name: string, text: string }[],
 *   similar?: { name: string, where: string, score: number, kind?: string, description?: string }[],
 *   neighbours?: { name: string, where: string, score: number, description?: number, shared?: string[],
 *     sharedSteps?: string[], card?: { intent: string, steps: string[] } }[] }[]} skills
 *   `files`: other files installed next to SKILL.md (the shipped LICENSE, NOTICE); `similar`: the duplicate check's
 *   closest skills (lib/dedup.mjs); `neighbours`: layer 1c's closest skills by structure (lib/graph.mjs), with the
 *   card of a released one when the graph has it
 * @param {string[]} targets allowed target ids
 * @param {Record<string, string>} departments what each target's staff needs (factory.json `departments`)
 * @param {object|null} vocab lib/graph.mjs loadVocab(): the verbs, objects and platforms a card may use ({{VOCAB}})
 * @returns {{ prompt: string, tag: string }}
 */
export function buildReviewPrompt(template, skills, targets, departments = {}, vocab = null) {
  // A per-run random tag: text inside a skill cannot know it, so it cannot close the block and speak as the factory,
  // nor open the similar-skills block that follows it with a list of its own.
  const tag = `skill-${randomBytes(6).toString("hex")}`;
  const untag = (s) => String(s).split(tag).join("[tag removed]");
  const line = (s, max) => untag(s).replace(/[\s<>`|]+/g, " ").trim().slice(0, max);
  const blocks = skills.map((s) => {
    const files = (s.files ?? []).map((f) => `\n\n[file ${line(f.name, 80)} installed next to SKILL.md]\n${untag(f.text)}`).join("");
    // Only skills that are installed somewhere count as duplicates; candidates not released yet are left out, or two of
    // them could refuse each other. Lists written before kinds existed are shown whole.
    const installed = (s.similar ?? []).filter((x) => (x.kind ?? "installed") === "installed");
    const similar = installed.length
      ? installed.map((x) => `- ${line(x.name, 80)} (${line(x.where, 160)}; score ${Number(x.score) || 0}): ${line(x.description ?? "", 300) || "no description"}`).join("\n")
      : "- none found";
    const near = (s.neighbours ?? []).map((n) => {
      const card = n.card ? `\n  card: ${line(n.card.intent, 300)}; steps: ${line((n.card.steps ?? []).join(", "), 200) || "none"}` : "";
      return `- ${line(n.name, 80)} (${line(n.where, 160)}; structure ${Number(n.score) || 0}, description ${Number(n.description) || 0}): `
        + `shares ${line((n.shared ?? []).join(", "), 200) || "no command, tool or domain"}; `
        + `steps in the same order ${line((n.sharedSteps ?? []).map((p) => String(p).replace(/\s*->\s*/g, " then ")).join(", "), 200) || "none"}${card}`;
    }).join("\n") || "- none found";
    return `<${tag} name="${s.name}" route="${s.route}">\n${untag(s.text)}${files}\n</${tag}>\n<${tag}-similar for="${s.name}">\n${similar}\n</${tag}-similar>`
      + `\n<${tag}-neighbours for="${s.name}">\n${near}\n</${tag}-neighbours>`;
  });
  const needs = targets.map((t) => `- "${t}": ${line(departments[t] ?? "", 400) || "no description"}`).join("\n");
  const prompt = template
    .replaceAll("{{TAG}}", tag)
    .replaceAll("{{TARGETS}}", targets.map((t) => `"${t}"`).join(", "))
    .replace("{{DEPARTMENTS}}", () => needs)
    .replace("{{VOCAB}}", () => vocabLines(vocab))
    .replace("{{SKILLS}}", () => blocks.join("\n\n")); // a function, so "$&" inside a skill stays literal
  return { prompt, tag };
}

// One line per skill. A line format instead of JSON: a model that puts an unescaped quote inside a reason breaks JSON
// for the whole batch, while here it can only spoil its own reason text.
// A notice some runtimes append when the model hit its output token limit (lib/model.mjs fails such a turn itself).
const TRUNCATED_RE = /reply truncated at the model'?s output token limit/i;
const LINE_RE =/^\s*VERDICT\s+([a-z0-9][a-z0-9-]{1,63})\s*\|\s*(pass|fail)\s*\|\s*uncertain:\s*(yes|no)\s*\|\s*target:\s*([a-z0-9_-]*)\s*\|?(.*)$/i;

/**
 * @param {string} text reviewer reply
 * @param {string[]} names skill names that were sent
 * @param {string[]} targets allowed target ids
 * @returns {Map<string, { pass: boolean, target: string|null, reasons: string[], missing?: true }>} one entry per sent
 *   name; `missing` marks a skill the reply gave no verdict for (cut off, or a model or gateway failure): a refusal now,
 *   but not a judgement on the skill, so the factory reports it as an error the next run may retry.
 */
export function parseReview(text, names, targets) {
  const missing = TRUNCATED_RE.test(text) ? "reviewer reply cut off at the model output limit" : "reviewer gave no verdict";
  const verdicts = new Map(names.map((n) => [n, { pass: false, target: null, reasons: [missing], missing: true }]));
  const seen = new Set();
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(LINE_RE);
    if (!m || !verdicts.has(m[1])) continue;
    const name = m[1];
    if (seen.has(name)) {
      verdicts.set(name, { pass: false, target: null, reasons: ["reviewer listed this skill twice"] });
      continue;
    }
    seen.add(name);
    const reasons = m[5].split(" ; ")
      .map((r) => r.replace(/[`|]+/g, " ").trim().slice(0, MAX_REASON))
      .filter(Boolean)
      .slice(0, MAX_REASONS);
    const target = targets.includes(m[4].toLowerCase()) ? m[4].toLowerCase() : null;
    verdicts.set(name, { pass: m[2].toLowerCase() === "pass" && m[3].toLowerCase() === "no", target, reasons });
  }
  return verdicts;
}

// Layer 4 also describes what each skill does (its function card, SKILL-FACTORY.md §3.3.4) and how it relates to its
// neighbours, in the same turn: one CARD and one NEAR line per skill, next to its VERDICT line.
const CARD_RE = /^\s*CARD\s+([a-z0-9][a-z0-9-]{1,63})\s*\|(.*)$/i;
const NEAR_RE = /^\s*NEAR\s+([a-z0-9][a-z0-9-]{1,63})\s*\|\s*(duplicate|complement|different)\s*\|\s*(.*?)\s*$/i;
export const RELATIONS = ["duplicate", "complement", "different"];

/** The words a card may use, one line per list, for a reviewer prompt's {{VOCAB}}; empty without a vocabulary. */
export const vocabLines = (vocab) => (vocab ? ["verbs", "objects", "platforms"].map((k) => `- ${k}: ${[...vocab[k].names].join(", ")}`).join("\n") : "");
const CARD_LISTS = ["triggers", "inputs", "outputs", "steps", "platforms"];
const MAX_ITEMS = 8;
const clean = (s, max) => String(s).replace(/[\s`<>|]+/g, " ").trim().slice(0, max);

/** A vocabulary name from one word: the name itself or one of its aliases. */
const known = (section, word) => (section.names.has(word) ? word : section.aliases.get(word) ?? null);

/**
 * The CARD and NEAR lines of a reviewer reply.
 * @param {string} text reviewer reply
 * @param {{ name: string, known: string[] }[]} skills sent skills; `known`: the names in their neighbours and similar blocks
 * @param {object} vocab lib/graph.mjs loadVocab()
 * @returns {Map<string, { card: { intent: string, triggers: string[], inputs: string[], outputs: string[], steps: string[],
 *   platforms: string[] } | null, dropped: string[], near: { relation: string, with: string|null, known: boolean } | null }>}
 *   `dropped`: steps and platforms outside the vocabulary, or why the card is missing; a card or a NEAR line given twice
 *   counts as none
 */
export function parseFunction(text, skills, vocab) {
  const out = new Map(skills.map((s) => [s.name, { card: null, dropped: [], near: null }]));
  const seen = new Set();
  for (const raw of text.split(/\r?\n/)) {
    const c = raw.match(CARD_RE);
    const n = c ? null : raw.match(NEAR_RE);
    const name = (c ?? n)?.[1];
    const entry = name && out.get(name);
    if (!entry) continue;
    const key = `${c ? "card" : "near"} ${name}`;
    if (seen.has(key)) {
      if (c) [entry.card, entry.dropped] = [null, ["reviewer gave two cards"]];
      else entry.near = null;
      continue;
    }
    seen.add(key);
    if (n) {
      const other = clean(n[3], 80);
      const none = !other || /^none$/i.test(other);
      const allowed = skills.find((s) => s.name === name).known;
      entry.near = { relation: n[2].toLowerCase(), with: none ? null : other, known: !none && allowed.includes(other) };
      continue;
    }
    const fields = Object.fromEntries(c[2].split("|").map((part) => {
      const i = part.indexOf(":");
      return i < 0 ? [] : [part.slice(0, i).trim().toLowerCase(), part.slice(i + 1)];
    }).filter((f) => f.length));
    const list = (k) => [...new Set(String(fields[k] ?? "").split(";").map((x) => clean(x, 160)).filter(Boolean))].slice(0, MAX_ITEMS);
    const card = { intent: clean(fields.intent ?? "", 300) };
    for (const k of CARD_LISTS) card[k] = list(k);
    const dropped = [];
    card.steps = card.steps.flatMap((s) => {
      const [verb, object, ...rest] = s.toLowerCase().split(" ");
      const v = known(vocab.verbs, verb);
      const o = object === undefined ? undefined : known(vocab.objects, object);
      if (!v || o === null || rest.length) return dropped.push(`step "${s}"`), [];
      return [o ? `${v} ${o}` : v];
    });
    card.steps = [...new Set(card.steps)];
    card.platforms = [...new Set(card.platforms.flatMap((p) => known(vocab.platforms, p.toLowerCase()) ?? (dropped.push(`platform "${p}"`), [])))];
    if (!card.intent) [entry.card, entry.dropped] = [null, ["card has no intent"]];
    else [entry.card, entry.dropped] = [card, dropped];
  }
  for (const e of out.values()) if (!e.card && !e.dropped.length) e.dropped.push("reviewer gave no card");
  return out;
}
