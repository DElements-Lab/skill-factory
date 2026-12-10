#!/usr/bin/env node
// Read a local, owner-scoped request envelope and write its plan to stdout.
import { readFileSync } from "node:fs";
import { normalizeMarkdownSources } from "../lib/personal/markdown.mjs";
import { planPersonalSkills } from "../lib/personal/planner.mjs";

const args = process.argv.slice(2);
if (args.length !== 1 || args[0].startsWith("-")) {
  console.error("Usage: node bin/plan-personal-skills.mjs <request.json>");
  process.exitCode = 2;
} else {
  try {
    const input = JSON.parse(readFileSync(args[0], "utf8"));
    const allowed = input?.request?.allowedSourceIds;
    if (!Array.isArray(allowed) || !Array.isArray(input.sources)) {
      throw new Error("Expected request.allowedSourceIds and sources arrays");
    }
    // The future web API will derive this scope from the authenticated member.
    // The CLI accepts a trusted local envelope; no storage or network lookup occurs.
    const allowedIds = new Set(allowed.map((id) => typeof id === "string" ? id.trim() : id));
    const admitted = input.sources.filter((source) => allowedIds.has(source?.id));
    const sources = normalizeMarkdownSources(admitted);
    const plan = planPersonalSkills({ ...input, sources });
    process.stdout.write(JSON.stringify(plan, null, 2) + "\n");
  } catch (error) {
    const reason = error instanceof SyntaxError ? "invalid JSON input" : error.message;
    console.error("Cannot plan personal skills:", reason);
    process.exitCode = 1;
  }
}
