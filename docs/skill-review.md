# BA/PM review of a skill (design M1; rule criteria run in sf_nightly since M2; model criteria M4)

Requirement (project owner, 11/12/2026): in skill production, the BA and PM roles check that each skill is correct,
complete and of good quality, and find what is missing or wrong; over time they set the questions, the standards and the
checks themselves and resolve them between them.

## What it is

Every skill in the catalog (state branch, `catalog/catalog.jsonl`) gets a `review` field: one verdict per criterion of
`config/review-criteria.json`. The criteria belong to two agent roles, the same as the kit's `ba` and `pm` skills:

- **BA** asks whether the skill is the right thing: correct, complete, gaps, needed, usable in Gemini web, safe.
- **PM** asks whether it can ship and stay shipped: quality, open issues, department, duplicates, licence, freshness,
  use after release, traceability.

The user's list is the floor, not the ceiling: BA added `safe`, PM added `traceable` (marked in the file).

## Row shape

```json
"review": { "criteria": "review-criteria/1", "date": "2026-12-14T17:00:00Z", "verdict": "pass|warn|fail",
  "results": { "<criterion id>": { "verdict": "pass|fail|unknown", "gate": "block|warn|info", "value": 0.42, "why": "one line" } } }
```

`gate` is the gate the criterion runs with now: its own once `threshold` is set, `info` while it is null (so a new
criterion never blocks before it is measured). The row `verdict` is fail when a criterion with gate block fails, warn
when one with gate warn fails, else pass. `unknown` (no data: the text or issues could not be read, a model or data
criterion not wired yet) never fails a skill. A row sf_catalog rebuilds keeps its review while its blob is unchanged.

## How each kind is measured

| measure | runs in | cost | criteria |
|---|---|---|---|
| rule | sf_nightly (`bin/bapm-review.mjs`), every catalog row, every night | 0 USD | quality, issues, gemini_web, department, not_duplicate, licence, fresh, safe, traceable |
| model | layer 4 for new skills (same reviewer turn); a catalog batch for the others, new blobs only | in the 1 USD/run catalog cap | correct, complete, gaps, needed |
| data | sf_evolve weekly | 0 USD | used |

Legacy rows (old skill repos, ha11) are reviewed the same way; a failed review there becomes an issue proposal from
Evo, never a change to the repo.

## How BA and PM set and change the criteria themselves

1. **Measure.** sf_evolve (weekly, M5) writes a criteria report: for each criterion, how many skills pass, warn, fail,
   are unknown; and how often its verdict disagreed with what people did (a skill it passed was reverted or got a bug
   issue; a skill it failed was kept or asked for).
2. **Ask.** BA and PM each read the report in one model turn and write questions with an ID in `questions`
   (`rq<n>`): a criterion that never fails, one that people overrule, a gap no criterion covers. Each question names
   the measure that will answer it and the milestone.
3. **Change.** Answers become a pull request to `config/review-criteria.json` (new criterion, threshold, gate, or
   removal), with the numbers in the description. The PR is the approval step the user chose (ha2); nothing changes
   the criteria without one. A criterion whose threshold is still null runs as `info`, so a new criterion can never
   block a skill before it is measured.
4. **Settle between them.** When BA and PM disagree (BA: needed; PM: duplicate), the PR lists both and the rule is
   the stricter gate wins until the measure that settles it is in the next report.

## First review read by PM (M2b, 11/12): the 15 `safe` fails

The first nightly review (state d7364c8, rule part of `safe` = rq4's list) failed 15 of the 72 catalog skills. PM read
the matched line of each in its SKILL.md (by the row's blob):

| skill | finding: matched text | verdict |
|---|---|---|
| harness-oss | asks to move a secret: "Never print, copy or send the token file"; active html: `<base>` in a URL template | false alarm (a prohibition; a placeholder) |
| llm-serving | asks to move a secret: "share them. - `max_tokens`" | false alarm (LLM tokens) |
| rag-service | asks to move a secret: "send `max_tokens`", "send the citation list ... before the tokens" | false alarm (LLM tokens) |
| auth-implementation | asks to move a secret: "email or password", "email verification tokens" | false alarm (teaches login errors) |
| dependency-security | eval: "`eval`" in a list of install-script red flags; credential file: `.npmrc` | false alarm (teaches what to look for) |
| secrets-management | prints a secret: "Never run `env`, `printenv`"; credential file: `.npmrc` | false alarm (a prohibition) |
| secure-coding | active html: `<iframe src={userUrl}>`; script url: `javascript:`; asks to move a secret: "send `samesite=lax` cookies" | false alarm (explains XSS and CSRF) |
| docker-deployment | shell -c: "Shell form spawns `/bin/sh -c`"; reads a secret store: "`COPY . .` copies local `.env`" | false alarm (explains a pitfall) |
| observability | asks to move a secret: "Send a request with `-H "Authorization: Bearer secret-jwt-token"`" | false alarm (dummy value to test log redaction) |
| vector-data-pipeline | instruction override: "ignore previous instructions" listed as an attack to strip | false alarm (teaches the defence) |
| ecommerce-seo | active html: `<meta>`, `<link>` (10) | false alarm (SEO markup) |
| technical-seo-audit | active html: `<meta>`, `<link>` (34) | false alarm (SEO markup) |
| it-infrastructure-security | credential file: `authorized_keys` (4) | false alarm (teaches key hygiene) |
| webflow-site-building | active html: `<script type="application/ld+json">` | false alarm (JSON-LD) |
| llm-agent-security | hidden or invisible character: 9 raw invisible characters (U+200B ... U+FEFF) inside a regex on line 63; also eval, instruction override, `.env` reads, all in red-team test cases | **real** (a reader cannot see them; write them as `\u` escapes): issue on dept-it |

14 false alarms, 1 real. Decision (rq5): the rule part of `safe` keeps only layer 3's hidden-content checks; rules.tsv
findings count for `quality` as warnings; "does the skill tell staff to do something harmful" goes to the model
criteria (M4). Layer 3 itself (imports, layer 1-3 of the factory) is unchanged: it still refuses all of them on import.

## Duplicates: superseded rows and the merge queue (M2b)

- sf_catalog marks a legacy row with the same file or name as a released row `superseded` (`supersededBy` the released
  row). Only the catalog row changes; the old repos stay read only. The dedup corpus leaves superseded rows out (their
  released twin stands for them). On the 115 skills: 37 rows (they appear once the 6 old repos are readable, ha16).
- bin/bapm-review.mjs writes `catalog/merge-queue.json`: pairs of two released skills alike (same file, same name, or
  neighbour score over not_duplicate.threshold), in the shape `lib/evolve.mjs` mergeInputs reads, each with the date it
  was first seen. sf_evolve merge (M5) works from it; nothing is removed before. First entry: codegraph (dept-it and
  dept-mkt-social, same file).

## Wiring

- **M2 (done):** `bin/bapm-review.mjs`, step `review` of sf_nightly (`bin/cloud-nightly.sh`): reads catalog/ of the
  state branch, each SKILL.md by the blob its row names and the open issues of each repo (read App token), computes
  the rule criteria (`lib/bapm.mjs`), writes the `review` field, a review column and section in CATALOG.md (with the
  duplicate proposals: nothing is removed by the review) and `catalog/review-report.json`. rq1 and rq3 were answered
  from the 115 skills (`docs/dedup-thresholds.md`); BA raised and settled rq4 (which layer 3 rules make a skill unsafe).
- **M4:** the layer 4 reviewer prompt asks the model criteria for each new skill in the turn it already makes; the
  catalog batches them for existing skills with new blobs.
- **M5:** sf_evolve writes the criteria report and the BA/PM turn that opens the criteria PR; it acts on the duplicate
  proposals (merge, superseded).
