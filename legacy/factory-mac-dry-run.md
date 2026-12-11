---
name: factory-mac-dry-run
description: Ship the skill-factory working tree to the IT Mac (with a backup), run node --test there, then a real select-skills dry run and a factory.mjs dry run on its output, and prove the state files did not change. Use to verify a batch on the Mac before any --record or --publish.
argument-hint: <ssh-alias> <run-name>
disable-model-invocation: true
allowed-tools: Read, Bash(git ls-files:*), Bash(git status:*), Bash(tar:*), Bash(ssh:*)
---

# Dry run of Loop A on the IT Mac

`$1` = ssh alias of the IT Mac (see the project memory), `$2` = run name (for example `p2b-run-1`). Never pass `--record` or
`--publish`: those are the user's call.

## 1. Check what the Mac runs now

1. On this PC: `git status --short` in the repo. Note uncommitted files and new untracked files that must ship.
2. Compare the Mac copy with HEAD (md5 of every tracked file, `md5 -q` on the Mac, `git show HEAD:<file> | md5sum` here).
   A file that differs and is not one of this batch's changes is a change made on the Mac: stop and ask the user.

## 2. Ship with a backup

1. List the files: `git ls-files` plus the new untracked files of the batch. Refuse to ship if any of them holds a CR
   (`grep -l $'\r'`): Windows line endings break the Mac copy.
2. First ship of the batch: `tar -cf - -T <list>` piped to `ssh $1`, which extracts into `~/skill-factory.<batch>-new`,
   checks that `~/skill-factory.bak-<yyyymmdd>-<batch>` does not exist yet, renames `~/skill-factory` to it, then renames
   the new folder to `~/skill-factory`. Later ships of the same batch extract over `~/skill-factory` (the backup stays).

## 3. Tests and state before

On the Mac, always with OpenClaw's Node: `source ~/harness-oss/bin/openclaw-env.sh`, then in `~/skill-factory`:
`node --test`. Then record `ls ~/.local/state/skill-factory/` and `md5 ~/.local/state/skill-factory/*`.
Also check that `~/.config/skill-factory/PAUSE` is absent (if present, select-skills selects nothing).

## 4. Real runs, in the background (select about 90 s, factory about 4 min for 6 skills)

1. `node bin/select-skills.mjs --out ~/skill-factory-work/$2 > ~/skill-factory-work/$2.log 2>&1` (the output folder must
   not exist). Read the log tail, then from `select-report.json`: `funnel`, `state`, `paused`, `room`, and the statuses
   the batch changed.
2. `node bin/factory.mjs ~/skill-factory-work/$2 > ~/skill-factory-work/$2-factory.log 2>&1`. Read the status line per
   skill and the reviewer reasons. The review prompts sent are in the newest `$TMPDIR/skill-factory-run-*/review-*.md`.

## 5. Verify

- `node --test` passed on the Mac (count of tests = count on Windows).
- Both runs exited 0; the factory log ends with `source outcomes: ... (dry run, not recorded)`.
- draft-skills (only once agent `skill_drafter` exists on the Mac): `node bin/draft-skills.mjs --out ~/skill-factory-work/$2-draft`
  then `factory.mjs` on that folder, same checks; read `draft-report.json` `funnel` and `pick`.
- `md5 ~/.local/state/skill-factory/*` and the file list are exactly as in step 3.
- Report the numbers (funnel, selected, statuses) and what is still "chưa verify" (for example the --publish paths).
