#!/bin/bash
# Usage: overlap.sh <worktree>. Open pull requests that change a file this branch changes too.
cd "$1" || exit 1
git diff --name-only $(git merge-base origin/main HEAD) HEAD | sort > /home/user/wt/out/3791b/mine.txt
gh api --paginate "repos/its-everdred/open-game-maker/pulls?state=open&per_page=100" --jq '.[]|"\(.number) \(.head.ref) \(.draft)"' | while read -r n ref draft; do
  shared=$(gh api --paginate "repos/its-everdred/open-game-maker/pulls/$n/files?per_page=100" --jq '.[].filename' 2>/dev/null | sort | comm -12 - /home/user/wt/out/3791b/mine.txt | tr '\n' ' ')
  [ -n "$shared" ] && echo "#$n $ref draft=$draft: $shared"
done
