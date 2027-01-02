#!/usr/bin/env bash
# All the tests of the app for the commit at HEAD, on Macs of your own (the settings of mac.sh), and the result on GitHub as a status
# of that commit. CI can wait an hour for a Mac. This starts from your machine, so no pull request can reach those Macs.
#   MAC_PARTS   in how many parts, each on the Mac that MAC_TURN gives it (default 1). More than one only helps with more than one Mac
set -euo pipefail
cd "$(dirname "$0")/../../.."
dir=${XDG_CONFIG_HOME:-$HOME/.config} conf=$dir/yolook/mac.conf
[ -f "$conf" ] || conf=$dir/palante/mac.conf # before the app was called Yolook
parts=${MAC_PARTS:-$(sed -n 's/^MAC_PARTS=//p' "$conf" 2>/dev/null || true)} parts=${parts:-1}
[ -z "$(git status --porcelain apps/ios name.xcconfig)" ] || { echo "all: there are changes without a commit" >&2; exit 1; }
sha=$(git rev-parse HEAD)
gh api "repos/{owner}/{repo}/commits/$sha" --silent 2>/dev/null || { echo "all: push the commit first, GitHub keeps the result with it" >&2; exit 1; }
# red-main.sh looks for this name.
tell() { gh api "repos/{owner}/{repo}/statuses/$sha" --silent -f context='iOS on own Macs' -f state="$1" -f description="$2"; }
REPO_URL=${REPO_URL:-$(git remote get-url origin | sed -E 's#^(ssh://)?git@([^:/]+)[:/]#https://\2/#; s#//[^/@]*@#//#; s#\.git$##')}
export REPO_URL MAC_AGAIN=yes

work=$(mktemp -d) pids=()
trap 'exit 130' INT TERM
trap '[ -n "${done:-}" ] || { kill "${pids[@]}" 2>/dev/null || true; tell error "Cut short"; }; rm -rf "$work"' EXIT
tell pending "Waiting for a Mac, or running"
for ((i = 1; i <= parts; i++)); do
  # The commit, not the folder, which can change meanwhile.
  mkdir "$work/$i" && git archive "$sha" apps/ios name.xcconfig | tar -x -C "$work/$i"
  args=()
  [ "$parts" = 1 ] || while read -r arg; do args+=("$arg"); done < <(node "$work/$i/apps/ios/scripts/shards.ts" "$i/$parts")
  [ "$parts" = 1 ] || [ ${#args[@]} -gt 0 ] || { echo "all: no tests for $i/$parts" >&2; exit 1; }
  "$work/$i/apps/ios/scripts/mac.sh" test ${args[@]+"${args[@]}"} > "$work/$i.log" 2>&1 & pids+=($!)
done
red=()
for i in "${!pids[@]}"; do wait "${pids[$i]}" || red+=($((i + 1))); done
sed -E '/^Test Case.*passed/d' "$work"/*.log
rm -rf apps/ios/build/all && mkdir -p apps/ios/build/all
for ((i = 1; i <= parts; i++)); do mv "$work/$i/apps/ios/build/out" "apps/ios/build/all/$i" 2>/dev/null || true; done

# xcodebuild is content with names that match no test.
passed=$(sed -nE 's/^mac: ([0-9]+) tests passed.*/\1/p' "$work"/*.log | awk '{n += $1} END {print n + 0}')
least=$(git show "$sha:apps/ios/UITests/DeckUITests.swift" | grep -cE '^    func test\w+\(')
again=$(awk '/^mac: failed once/ {n++} END {print n + 0}' "$work"/*.log)
done=yes
took="$((SECONDS / 60)) min with the wait"
if [ ${#red[@]} = 0 ] && [ "$passed" -gt "$least" ]; then
  tell success "$passed tests passed$([ "$again" = 0 ] || echo ', some the second time'), $took"; echo "all: GREEN, $passed tests, $took: $sha"
else
  tell failure "Red$([ ${#red[@]} = 0 ] && echo ": only $passed tests ran" || true), $took"; echo "all: RED, $took, logs in apps/ios/build/all: $sha"; exit 1
fi
