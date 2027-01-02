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
second=$(api "actions/runs/$RUN" --jq .conclusion)
if [ "$second" = success ]; then echo "::warning::Green the second time, so a test is not steady: $url"; exit; fi

owner() { api "commits/$1/pulls" --jq '[.[] | select(.merged_at)][0].number // empty'; }
pr=$(owner "$sha")
[ -n "$pr" ] || { echo "::error::$sha broke main and has no pull request: $url"; exit 1; }
# A job that GitHub found no machine for is cancelled, and its run a failure all the same.
if [ "$second" = failure ] && [ "$(api "actions/runs/$RUN/jobs?per_page=100" --jq '[.jobs[] | select(.conclusion == "failure")] | length')" = 0 ]; then second=cancelled; fi
prs=("$pr")
tell() { for one in "${prs[@]}"; do gh pr comment "$one" --repo "$GITHUB_REPOSITORY" --body "$1"; done; }
if [ "$second" != failure ]; then
  tell "A check of main failed with this change, and the second time it ended as $second. That does not say that the change is wrong, so it stays. Somebody has to look: $url"; exit 1
fi

# From the last green commit of main to this one. A run that was cancelled or never ended says nothing of its commit.
green='' red=''
while read -r conclusion commit; do
  case $conclusion in success) green=$commit; break ;; failure) red=yes; break ;; esac
done < <(api "actions/workflows/$workflow/runs?branch=main&event=push&status=completed&per_page=50" --jq ".workflow_runs[] | select(.id < $RUN) | \"\(.conclusion) \(.head_sha)\"")
if [ -n "$red" ]; then tell "Main is red with this change too, but it was red before it, so it stays: $url"; exit 1; fi
if [ -z "$green" ] || ! git merge-base --is-ancestor "$green" "$sha"; then tell "Main is red with this change, and there is no green commit before it to compare with, so it stays. Somebody has to look: $url"; exit 1; fi
# Of one pull request they can be several: they are rebased onto main, one by one.
commits=() stray=''
for commit in $(git rev-list "$green..$sha"); do
  commits+=("$commit")
  one=$(owner "$commit")
  if [ -z "$one" ]; then stray=yes; elif [[ " ${prs[*]} " != *" $one "* ]]; then prs+=("$one"); fi
done
if [ ${#prs[@]} -gt 1 ] || [ -n "$stray" ]; then
  tell "Main is red, also the second time, and it can be because of any of the changes since $green, this one among them. Nothing is reverted by itself. Somebody has to look now: $url"; exit 1
fi
# The tests of the app run on Macs of our own before the merge, and all.sh leaves the result with the last commit of the pull request.
# With that in green, the red of GitHub's Macs is more likely theirs.
if [ "$(api "actions/workflows/$workflow" --jq .path)" = .github/workflows/ios.yml ]; then
  head=$(gh pr view "$pr" --repo "$GITHUB_REPOSITORY" --json headRefOid --jq .headRefOid)
  if [ "$(api "commits/$head/status?per_page=100" --jq '[.statuses[] | select(.context == "iOS on own Macs")][0].state // empty')" = success ]; then
    tell "The tests of the app failed twice on the Macs of GitHub with this change, which passed them on other Macs before the merge. It stays. Somebody has to look: $url"; exit 1
  fi
fi
labels=$(gh pr view "$pr" --repo "$GITHUB_REPOSITORY" --json labels --jq '.labels[].name')
# Without a label, like one from a fork, it counts as hard.
if ! grep -qx 'easy to undo' <<< "$labels" || grep -qx 'hard to undo' <<< "$labels"; then
  tell "Main is red since this change, also the second time: $url. It is not labelled as easy to undo, so nothing reverts it by itself. Somebody has to look now."; exit 1
fi
tell "Main is red since this change, also the second time: $url. Without a fix on main it is reverted half an hour after it failed."
left=$((failed + ${WAIT:-1800} - $(date +%s)))
[ "$left" -le 0 ] || sleep "$left"

# What came to main after this one: a fix may still be running. A pull request can come from a branch called main, and is not one.
later() { api "actions/workflows/$workflow/runs?branch=main&per_page=50" --jq "[.workflow_runs[] | select(.id > $RUN and .event != \"pull_request\" and $1)] | length"; }
until [ "$(later '.status != "completed"')" = 0 ]; do sleep "${POLL:-30}"; done
if [ "$(later '.conclusion == "success"')" != 0 ]; then echo "Main is green again"; exit; fi
git fetch -q origin main
git checkout -q --detach origin/main
if git revert --no-edit "${commits[@]}" && git push -q origin HEAD:main; then
  # What this token pushes starts no checks by itself.
  for file in ci.yml ios.yml; do gh workflow run "$file" --ref main --repo "$GITHUB_REPOSITORY"; done
  tell "Reverted in $(git rev-parse HEAD), because main was still red: $url. Open it again with the fix."
else
  tell "Main is still red since this change and it could not be reverted by itself: $url. Somebody has to look now."; exit 1
fi
