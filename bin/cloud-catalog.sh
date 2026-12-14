#!/usr/bin/env bash
# sf_catalog on Harness Cloud, one step (user's choices ha11-ha14 of 11/12):
#   tokens  a read App token for every repo of config/catalog.json; a repo the App cannot read is named (WARNING) and
#           left out, its rows carried over from the earlier catalog. In mode write, a publish App token for skill-factory
#           only (contents:write), for the state branch. Both revoked on exit; neither is ever on a command line.
#   clone   each readable repo, history without blobs (dates and release tags of each SKILL.md), and the state branch.
#   check   dept-it's tools/validate-skills.mjs (its main, the trusted copy) on every repo with validate: true. A repo that
#           fails turns the run red at the end, after the catalog is built and written; one not read is a WARNING.
#   build   bin/catalog.mjs with the state branch's catalog/ as --prev (cards reused by blob).
#   gemini  bin/gemini-sync.mjs: the skill library of each department (config/gemini.json) built from the same checkouts; in
#           mode write its Drive file is rewritten when the bytes changed. A library that fails turns the run red at the end.
#   write   mode write only: catalog/ of the state branch written over, this run's model spend appended to spend.jsonl, pushed.
# Env: SF_MODE dry|write, SF_CARDS model|none, SF_READ_KEY, SF_PUBLISH_KEY (write), SF_MODEL_KEY (cards model), SF_DRIVE_SA
# (write: the service account key's JSON, an Editor of the library files).
# Exit 0 done, 1 failed, a repo does not pass the validator, or a Gemini library was not written.
set -u
MODE="${SF_MODE:-dry}"
CARDS="${SF_CARDS:-model}"
case "$MODE" in dry|write) ;; *) echo "SF_MODE must be dry or write" >&2; exit 2 ;; esac
case "$CARDS" in model|none) ;; *) echo "SF_CARDS must be model or none" >&2; exit 2 ;; esac
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
rm -f "$HOME/.netrc"
git config --local --unset-all 'http.https://github.com/.extraheader' || true

cfg() { node -p "$1"; }
owner="$(cfg 'require("./config/factory.json").owner')"
repos="$(cfg 'require("./config/catalog.json").repos.map((r) => r.repo).join(" ")')"
checked="$(cfg 'require("./config/catalog.json").repos.filter((r) => r.validate).map((r) => r.repo).join(" ")')"
read_app="$(cfg 'require("./infra/account.json").github.readAppId || ""')"
pub_app="$(cfg 'require("./infra/account.json").github.publishAppId || ""')"
[ -n "$read_app" ] && [ -n "$pub_app" ] || { echo "App ids missing in infra/account.json" >&2; exit 1; }

tok="$HOME/.config/harness-mirror"
W="$(mktemp -d)"
mkdir -p "$tok"
chmod 700 "$tok" "$W"
revoke() {
  [ -s "$1" ] || return 0
  node -e 'const t=require("fs").readFileSync(process.argv[1],"utf8").trim();fetch("https://api.github.com/installation/token",{method:"DELETE",headers:{Authorization:"Bearer "+t,Accept:"application/vnd.github+json"}}).then(r=>console.log("token revoked: HTTP "+r.status),e=>console.log("revoke failed: "+e.message))' "$1"
  rm -f "$1"
}
cleanup() { rm -f "$W/drive-sa.json"; revoke "$tok/catalog-write-token"; revoke "$tok/catalog-read-token"; revoke "$tok/catalog-probe-token"; }
trap cleanup EXIT
read_token() { # $1 comma list, $2 out file
  node bin/app-token.mjs --app-id "$read_app" --owner "$owner" --repos "$1" --permissions contents:read --key-env SF_READ_KEY --out "$2"
}

echo "== tokens"
all="$(echo $repos | tr ' ' ',')"
readable="$repos"
missing=""
if ! read_token "$all" "$tok/catalog-read-token"; then
  # One repo out of the App's reach fails the whole request: find which, one repo at a time.
  readable=""
  for r in $repos; do
    if read_token "$r" "$tok/catalog-probe-token" >/dev/null 2>&1; then readable="$readable $r"; else missing="$missing $r"; fi
    revoke "$tok/catalog-probe-token" >/dev/null
  done
  readable="$(echo $readable)"; missing="$(echo $missing)"
  echo "WARNING the read App cannot read: $missing"
  [ -n "$readable" ] || { echo "the read App reads none of the catalog repos" >&2; exit 1; }
  read_token "$(echo $readable | tr ' ' ',')" "$tok/catalog-read-token" || exit 1
fi
case " $readable " in *" skill-factory "*) ;; *) echo "the read App cannot read skill-factory (state branch)" >&2; exit 1 ;; esac
if [ "$MODE" = write ]; then
  node bin/app-token.mjs --app-id "$pub_app" --owner "$owner" --repos skill-factory --permissions contents:write \
    --key-env SF_PUBLISH_KEY --out "$tok/catalog-write-token" || exit 1
fi
unset SF_READ_KEY SF_PUBLISH_KEY
if [ -n "${SF_DRIVE_SA:-}" ]; then
  # A Harness file secret may arrive as base64 of the file.
  case "$SF_DRIVE_SA" in
    "{"*) (umask 077; printf '%s' "$SF_DRIVE_SA" > "$W/drive-sa.json") ;;
    *) (umask 077; printf '%s' "$SF_DRIVE_SA" | base64 -d > "$W/drive-sa.json") ;;
  esac
fi
unset SF_DRIVE_SA
cat > "$W/askpass.sh" <<'EOF'
#!/bin/sh
case "$1" in
  Username*) printf '%s\n' x-access-token ;;
  *) tr -d '\r\n' < "$TOKEN_FILE" ;;
esac
EOF
chmod 700 "$W/askpass.sh"
git_as() { # git with one token file, never on the command line
  local file="$1"; shift
  GIT_ASKPASS="$W/askpass.sh" GIT_TERMINAL_PROMPT=0 TOKEN_FILE="$file" git -c credential.helper= "$@"
}

echo "== clone"
set --
for r in $readable; do
  if git_as "$tok/catalog-read-token" clone -q --filter=blob:none "https://github.com/$owner/$r.git" "$W/src/$r"; then
    set -- "$@" "$r=$W/src/$r"
    echo "$r: $(git -C "$W/src/$r" rev-parse --short HEAD), $(git -C "$W/src/$r" tag | wc -l) tags"
  else
    echo "WARNING $r: clone failed"; missing="$(echo $missing $r)"
  fi
done
STATE="$W/state"
if git_as "$tok/catalog-read-token" clone -q --depth 1 --branch state "https://github.com/$owner/skill-factory.git" "$STATE" 2>/dev/null; then
  echo "state: $(git -C "$STATE" rev-parse --short HEAD)$( [ -d "$STATE/catalog" ] && echo ", catalog/ present" )"
else
  echo "state branch not readable" >&2; exit 1
fi
revoke "$tok/catalog-read-token"

echo "== check"
validator="$W/src/dept-it/tools/validate-skills.mjs"
[ -f "$validator" ] || { echo "trusted validator: dept-it tools/validate-skills.mjs not readable" >&2; exit 1; }
echo "validator: dept-it $(git -C "$W/src/dept-it" rev-parse --short HEAD), sha256 $(sha256sum "$validator" | cut -c1-16)"
bad=""; unread=""; drift=""; passed=0
for r in $checked; do
  if [ ! -d "$W/src/$r/.git" ]; then
    unread="$unread $r"; echo "WARNING check $r: NOT READ"
  elif node "$validator" "$W/src/$r" > "$W/check.log" 2>&1; then
    passed=$((passed + 1)); echo "check $r: PASS, $(tail -n 1 "$W/check.log")"
  else
    bad="$bad $r"; echo "check $r: FAIL"; sed 's/^/    /' "$W/check.log"
  fi
  # X12: the copy a repo keeps for its Macs and local runs. Not used here (dept-it's is), so a stale copy only warns.
  copy="$W/src/$r/tools/validate-skills.mjs"
  # Line endings do not count: measured 14/12, Common-Skills keeps the same file with CRLF.
  if [ "$r" != dept-it ] && [ -f "$copy" ] && [ "$(tr -d '\r' < "$copy" | sha256sum)" != "$(tr -d '\r' < "$validator" | sha256sum)" ]; then
    drift="$drift $r"; echo "WARNING check $r: tools/validate-skills.mjs differs from dept-it's (sha256 $(sha256sum "$copy" | cut -c1-16)): copy dept-it's over it"
  fi
done
echo "check: $passed pass, $(echo $bad | wc -w) fail, $(echo $unread | wc -w) not read, $(echo $drift | wc -w) stale copies"

echo "== build ($MODE, cards $CARDS)"
rec=""; [ "$MODE" = write ] && rec="--record"
node bin/catalog.mjs --out "$W/catalog" --prev "$STATE/catalog" --state "$STATE" $rec --cards "$CARDS" \
  --missing "$(echo $missing | tr ' ' ',')" "$@" || exit 1
node -e 'const r=require(process.argv[1]);console.log(JSON.stringify({total:r.total,withCard:r.withCard,missing:r.missing,carried:r.carried,departments:r.departments,cards:{...r.cards,failed:r.cards.failed.length},duplicates:r.duplicates}))' "$W/catalog/catalog-report.json"
sed -n '1,40p' "$W/catalog/CATALOG.md"

echo "== gemini ($MODE)"
push=""; [ "$MODE" = write ] && [ -s "$W/drive-sa.json" ] && push="--push --key $W/drive-sa.json"
gemini=ok
node bin/gemini-sync.mjs --catalog "$W/catalog" --out "$W/gemini" $push "$@" || gemini=failed
[ "$MODE" = dry ] || [ -n "$push" ] || { echo "no Drive key: the Gemini libraries were not written"; gemini=failed; }

if [ "$MODE" = write ]; then
  echo "== write"
  # Written over, not replaced: review-report.json and merge-queue.json (dates first seen) belong to sf_nightly.
  mkdir -p "$STATE/catalog"
  cp -R "$W/catalog/." "$STATE/catalog/"
  git -C "$STATE" add -A catalog spend.jsonl
  if git -C "$STATE" diff --cached --quiet; then
    echo "state: catalog unchanged"
  else
    git -C "$STATE" -c user.name=skill-factory-bot -c user.email=skill-factory-bot@users.noreply.github.com \
      commit -q -m "state: sf_catalog $(date -u +%Y-%m-%dT%H:%MZ)"
    git_as "$tok/catalog-write-token" -C "$STATE" push -q origin HEAD:refs/heads/state || { echo "state push failed" >&2; exit 1; }
    echo "state: pushed $(git -C "$STATE" rev-parse --short HEAD)"
  fi
fi

if [ "$gemini" != ok ]; then echo "FAILED a Gemini library (see == gemini)" >&2; fi
if [ -n "$bad" ]; then
  echo "FAILED the validator:$bad (see == check)" >&2
  exit 1
fi
[ "$gemini" = ok ]
