#!/usr/bin/env bash
# The quick check before a push: types, the tests of the server and, when the app changed, its unit tests and the interface
# tests that the change edits, on the Mac of apps/ios/scripts/mac.sh. CI runs the rest. The last line says how it went.
set -uo pipefail
cd "$(dirname "$0")/.."
out=$(mktemp -d); trap 'rm -rf "$out"' EXIT
names=() pids=() red=() note=
start() { local name=$1; shift; "$@" > "$out/$name" 2>&1 & names+=("$name") pids+=($!); }
start types npm run --silent typecheck
start server npm test --silent
ios=$(node apps/ios/scripts/changed.ts) || { echo "check: RED: git fetch origin first" ; exit 1; }
if [ -n "$ios" ]; then
  conf=${XDG_CONFIG_HOME:-$HOME/.config}
  if [ -n "${MAC_HOST:-}" ] || [ -f "$conf/yolook/mac.conf" ] || [ -f "$conf/palante/mac.conf" ]; then
    # shellcheck disable=SC2086
    start ios apps/ios/scripts/mac.sh test $ios
  else note=", the app NOT tested: no Mac is set"; fi
fi
for i in "${!pids[@]}"; do
  wait "${pids[$i]}" && continue
  red+=("${names[$i]}")
  echo "== ${names[$i]}"; grep -vE '^(✔|ℹ)|^Test Case.*passed' "$out/${names[$i]}" | tail -40
done
if [ ${#red[@]} = 0 ]; then echo "check: GREEN in $SECONDS s: ${names[*]}$note"; else echo "check: RED in $SECONDS s: ${red[*]}$note"; exit 1; fi
