#!/bin/bash
# Commit the results to this temporary branch.
set -e
git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
git add -f results
git commit -qm "test results: $1 (#3663)"
for _ in 1 2 3; do git pull -q --rebase origin "$GITHUB_REF_NAME" && git push -q origin "HEAD:$GITHUB_REF_NAME" && exit 0; sleep 3; done
exit 1
