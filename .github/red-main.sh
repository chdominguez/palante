#!/usr/bin/env bash
# A check failed on main. What failed runs once more. If it is still red half an hour after it failed, the pull request
# that broke it is reverted and told so. Run by red-main.yml, never with code of a pull request.
#   RUN   id of the failed run      GITHUB_REPOSITORY, GH_TOKEN   as GitHub gives them
#   WAIT  seconds from the failure to the revert (default 1800)      POLL   seconds between looks (default 30)
set -euo pipefail
api() { gh api "repos/$GITHUB_REPOSITORY/$1" "${@:2}"; }
read -r sha workflow failed url < <(api "actions/runs/$RUN" --jq '[.head_sha, .workflow_id, (.updated_at | fromdate), .html_url] | @tsv')

gh run rerun "$RUN" --failed --repo "$GITHUB_REPOSITORY"
sleep "${POLL:-30}"
until [ "$(api "actions/runs/$RUN" --jq .status)" = completed ]; do sleep "${POLL:-30}"; done
if [ "$(api "actions/runs/$RUN" --jq .conclusion)" = success ]; then echo "::warning::Green the second time, so a test is not steady: $url"; exit; fi

# All the commits of the pull request: they are rebased onto main, one by one.
owner() { api "commits/$1/pulls" --jq '[.[] | select(.merged_at)][0].number // empty'; }
pr=$(owner "$sha")
[ -n "$pr" ] || { echo "::error::$sha broke main and has no pull request: $url"; exit 1; }
commits=() at=$sha
while [ "$(owner "$at")" = "$pr" ]; do commits+=("$at"); at=$(git rev-parse "$at^"); done
tell() { gh pr comment "$pr" --repo "$GITHUB_REPOSITORY" --body "$1"; }

before=$(api "actions/workflows/$workflow/runs?branch=main&event=push&status=completed&per_page=50" \
  --jq "[.workflow_runs[] | select(.id < $RUN and (.conclusion == \"success\" or .conclusion == \"failure\"))][0].conclusion // \"success\"")
if [ "$before" != success ]; then tell "Main is red with this change too, but it was red before it, so it stays: $url"; exit 1; fi
if gh pr view "$pr" --repo "$GITHUB_REPOSITORY" --json labels --jq '.labels[].name' | grep -qx 'hard to undo'; then
  tell "Main is red since this change, also the second time: $url. It is hard to undo, so nothing reverts it by itself. Somebody has to look now."; exit 1
fi
tell "Main is red since this change, also the second time: $url. Without a fix on main it is reverted half an hour after it failed."
left=$((failed + ${WAIT:-1800} - $(date +%s)))
[ "$left" -le 0 ] || sleep "$left"

green=$(api "actions/workflows/$workflow/runs?branch=main&status=success&per_page=20" --jq "[.workflow_runs[] | select(.id > $RUN)] | length")
if [ "$green" != 0 ]; then echo "Main is green again"; exit; fi
git fetch -q origin main
git checkout -q --detach origin/main
if git revert --no-edit "${commits[@]}" && git push -q origin HEAD:main; then
  # What this token pushes starts no checks by itself.
  gh workflow run ci.yml --ref main --repo "$GITHUB_REPOSITORY"
  gh workflow run ios.yml --ref main --repo "$GITHUB_REPOSITORY"
  tell "Reverted in $(git rev-parse HEAD), because main was still red: $url. Open it again with the fix."
else
  tell "Main is still red since this change and it could not be reverted by itself: $url. Somebody has to look now."; exit 1
fi
