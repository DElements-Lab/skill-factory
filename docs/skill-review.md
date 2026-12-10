# BA/PM review of a skill (design M1; rule criteria run in sf_nightly since M2; model criteria M4)

User, 11/12: "ở phần sản xuất skill thì BA PM lưu ý đánh giá skill có đúng, đủ, chất lượng không, có thiếu hay có vấn đề
gì không,... sau này chúng mày phải tự đặt ra vấn đề, đặt tiêu chuẩn, đặt câu hỏi,... và tự giải quyết với nhau".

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
