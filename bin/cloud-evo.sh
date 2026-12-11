#!/usr/bin/env bash
# sf_evo on Harness Cloud, one step (docs/signals.md; user's choices ha26-ha29 of 11/12). No model is called.
#   read    a read App token for skill-factory (contents:read): the branches state (catalog/) and data/signals; revoked.
#   report  bin/evo.mjs report: gaps, skills, silent Macs, unread share, as JSON and markdown in this log.
#   issues  mode write only: a publish App token with issues:write and nothing else, then bin/evo.mjs issues.
# Env: SF_MODE dry|write, SF_READ_KEY, SF_PUBLISH_KEY (write).
# Exit 0 done (also before the first signal has arrived), 1 failed.
set -u
MODE="${SF_MODE:-dry}"
case "$MODE" in dry|write) ;; *) echo "SF_MODE must be dry or write" >&2; exit 2 ;; esac
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
rm -f "$HOME/.netrc"
git config --local --unset-all 'http.https://github.com/.extraheader' || true

cfg() { node -p "$1"; }
owner="$(cfg 'require("./config/factory.json").owner')"
branch="$(cfg 'require("./config/signals.json").branch')"
read_app="$(cfg 'require("./infra/account.json").github.readAppId || ""')"
pub_app="$(cfg 'require("./infra/account.json").github.publishAppId || ""')"
[ -n "$read_app" ] && [ -n "$pub_app" ] || { echo "App ids missing in infra/account.json" >&2; exit 1; }
url="https://github.com/$owner/skill-factory.git"
W="$(mktemp -d)"
chmod 700 "$W"
revoke() {
  [ -s "$1" ] || return 0
  node -e 'const t=require("fs").readFileSync(process.argv[1],"utf8").trim();fetch("https://api.github.com/installation/token",{method:"DELETE",headers:{Authorization:"Bearer "+t,Accept:"application/vnd.github+json"}}).then(r=>console.log("token revoked: HTTP "+r.status),e=>console.log("revoke failed: "+e.message))' "$1"
  rm -f "$1"
}
trap 'revoke "$W/read-token"; revoke "$W/issues-token"' EXIT

echo "== read"
node bin/app-token.mjs --app-id "$read_app" --owner "$owner" --repos skill-factory --permissions contents:read \
  --key-env SF_READ_KEY --out "$W/read-token" || exit 1
unset SF_READ_KEY
cat > "$W/askpass.sh" <<'EOF'
#!/bin/sh
case "$1" in
  Username*) printf '%s\n' x-access-token ;;
  *) tr -d '\r\n' < "$TOKEN_FILE" ;;
esac
EOF
chmod 700 "$W/askpass.sh"
git_read() { # git with the read token, never on the command line
  GIT_ASKPASS="$W/askpass.sh" GIT_TERMINAL_PROMPT=0 TOKEN_FILE="$W/read-token" git -c credential.helper= -c core.symlinks=false "$@"
}
git_read ls-remote --exit-code --heads "$url" "refs/heads/$branch" >/dev/null; rc=$?
if [ "$rc" = 2 ]; then echo "no branch $branch yet: no Mac has sent anything, nothing to report"; exit 0; fi
[ "$rc" = 0 ] || { echo "skill-factory not readable" >&2; exit 1; }
git_read clone -q --depth 1 --single-branch --branch state "$url" "$W/state" || exit 1
git_read clone -q --depth 1 --single-branch --branch "$branch" "$url" "$W/signals" || exit 1
revoke "$W/read-token"

echo "== report"
node bin/evo.mjs report --signals "$W/signals" --catalog "$W/state/catalog" --out "$W/out" || exit 1
[ "$MODE" = write ] || { echo "mode dry: no issue touched"; exit 0; }

echo "== issues"
node bin/app-token.mjs --app-id "$pub_app" --owner "$owner" --repos skill-factory --permissions issues:write \
  --key-env SF_PUBLISH_KEY --out "$W/issues-token" \
  || { echo "no issues token: the publishing App needs the permission Issues: Read and write (docs/signals.md)" >&2; exit 1; }
unset SF_PUBLISH_KEY
node bin/evo.mjs issues --report "$W/out/evo-report.json" --token "$W/issues-token"
