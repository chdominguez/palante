#!/usr/bin/env bash
# Builds the app and runs one part of its tests on the Mac it is on: scripts/ci.sh 2/4 [xcodebuild args...]
# What fails runs once more, alone and in a new process, because the Macs of GitHub stall now and then. What fails twice is red.
set -euo pipefail
cd "$(dirname "$0")/.."
part=${1:?a part, like 2/4}; shift
args=("$@")
while read -r arg; do args+=("$arg"); done < <(node scripts/shards.ts "$part")
# An empty list would run them all, and hide that the split broke.
[ "$part" = 1/1 ] || [ ${#args[@]} -gt $# ] || { echo "ci: no tests for $part" >&2; exit 1; }

mkdir -p build
command -v xcodegen > /dev/null || brew install --quiet xcodegen
xcodegen generate --quiet
xcodebuild build-for-testing -quiet -project Deck.xcodeproj -scheme Deck -destination 'generic/platform=iOS Simulator' -derivedDataPath build/dd \
  ARCHS=arm64 CODE_SIGN_IDENTITY=- COMPILER_INDEX_STORE_ENABLE=NO
echo "ci: built after $SECONDS s"
# Not while the app builds: these Macs have three cores, and together both take twice as long as one after the other.
# And not left to xcodebuild, which does not wait for the end of the start: the first call about notices then took a quarter of an hour.
udid=$(xcrun simctl list devices available -j | jq -r '[.devices | to_entries | sort_by(.key)[].value[] | select(.name == "iPhone 17")] | last.udid')
scripts/quiet.sh "$udid"
xcrun simctl bootstatus "$udid" -b > build/boot.log 2>&1 || { cat build/boot.log >&2; exit 1; }
echo "ci: simulator ready after $SECONDS s"

run() {
  local out=$1; shift
  xcodebuild test-without-building -project Deck.xcodeproj -scheme Deck -derivedDataPath build/dd -destination "id=$udid" \
    -parallel-testing-enabled NO -collect-test-diagnostics never -resultBundlePath "build/$out.xcresult" "$@" 2>&1 | tee "build/$out.log"
}
# xcodebuild is content with a name that matches no test.
passed() { [ "$(xcrun xcresulttool get test-results summary --path "build/$1.xcresult" | jq .passedTests)" -ge "$2" ] || { echo "ci: fewer than $2 tests passed" >&2; exit 1; }; }
run first ${args[@]+"${args[@]}"} && { passed first 1; echo "ci: $part passed after $SECONDS s"; exit; }
again=()
while read -r test; do again+=("$test"); done < <(scripts/again.sh build/first.xcresult build/first.log)
least=${#again[@]}
[ "$least" != 0 ] || again=(${args[@]+"${args[@]}"}) least=1
echo "::warning::Failed once, runs again: ${again[*]-}"
run second ${again[@]+"${again[@]}"}
passed second "$least"
echo "ci: $part passed the second time after $SECONDS s"
