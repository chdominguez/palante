#!/usr/bin/env bash
# What to run once more after a failed run: scripts/again.sh RESULT.xcresult LOG prints an -only-testing for each test that failed.
# It prints nothing when all of it has to run again: without that list, or when the process of the unit tests died with some still to run.
set -euo pipefail
list=$(xcrun xcresulttool get test-results tests --path "$1" | jq -r '
  .testNodes[] | .. | objects | select(.nodeType? | . == "Unit test bundle" or . == "UI test bundle") | .name as $bundle
  | .. | objects | select(.nodeType? == "Test Case" and .result == "Failed") | "-only-testing:\($bundle)/\(.nodeIdentifier)"' | sort -u)
# xcodebuild starts a new process after any interface test that fails, and goes on with the next one.
if grep -qE 'encountered an error|Testing was canceled' "$2" || { grep -q 'Restarting after' "$2" && grep -q '^-only-testing:Tests/' <<< "$list"; }; then exit; fi
[ -z "$list" ] || echo "$list"
