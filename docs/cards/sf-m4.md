# sf-m4 (14/12/2026): close sf-m3, conflicts X1 and X12

Task t3f2407. Built from `origin/main` 4602dbe (PR #73 merged).

## §4c close of sf-m3
| Item | Result |
|---|---|
| Code bundle | `skill-factory-bundle-2026-12-14-4602dbe.zip`, 171 files, secret scan exit 0; 171/171 files byte-identical to `git archive 4602dbe`; SHA-256 `50f8abbd…1640`. Same Drive file as the 496b62a bundle (that one stays in its version history) |
| Drive layout | The shared drive was reorganised 14/12 08:24 by IT: root `1Mncs…` holds the Sheet, `01 Runners › Skill Factory › Source` (code, README of source), `02 Program Knowledge` (00_README, 02_DESIGN, 08_REPORTS, 10_GEMINI), `03 Releases` (05_QA). The old `SKILL FACTORY` folder keeps the other empty sections. `drive_folder` now points at the new root, else `timeline.py` would not see the Sheet and would make a second one |
| Timeline | `timeline.py push` updated the same Sheet; `verify`: VERIFY OK, 19 tasks, 10 done, 2 blocked, 53% |
| 00_README, CODE doc, Source README | status 14/12 and 53%, bundle 4602dbe and its link, DEBRIEF 14/12 row, note on the new layout |
| DEBRIEF | `02 Program Knowledge › 08_REPORTS › 2026-12-14_DEBRIEF kiểm skill trên Cloud, đồ thị skill, gốc lỗi dịch vụ AI_v1` |
| Google task | existing project task: STATUS 14 Dec 2026, DEBRIEF 14/12, folder link to the new root; read back equal to what was sent |

Docs API is off in the gws project, so the Docs were edited by Drive HTML export, text replace, re-upload into the same file id
(version history keeps the old text). Lists lose their bullets on that round trip unless `ul`/`li` attributes are stripped.

## Conflicts owned by skill-factory (ha-m5 "Kết quả 14/12")
| Item | ha-m5 asked | Measured 14/12 | Conclusion |
|---|---|---|---|
| X1 | cloud check on all 9 repos once the App is on SCM, FAD, Fashion | `sf_catalog` checks every readable repo with dept-it's validator (PR #66, #73); 6/9 on Cloud, 9/9 by hand | No code change. Waits for sf4 (NEED-04); then the next `sf_catalog` run covers 9/9 (SF-17) |
| X12 | copy the validator into each repo; rulesets on the 3 new repos | `tools/validate-skills.mjs` in the 9 validated repos: 9/9 same as dept-it's (CRLF ignored). Legacy `IT-skills`, `Manager-Skills` keep older copies but are not validated (`config/catalog.json`). Rulesets on SCM, FAD, Fashion: 4/5 active (`default-branch-protect`, `sf-push-paths`, `tags-immutable`, `tags-other-create`) | No PR. Copies are current; `sf_catalog` warns when one drifts (copy then goes by PR, `sf-push-paths` blocks `tools/**` by design). The 5th ruleset `skills-tag-create` names the publishing App, so it waits for sf4: `node bin/infra.mjs --only targets` after the install |
