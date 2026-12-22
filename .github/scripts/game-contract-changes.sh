#!/usr/bin/env bash
# Match game-facing code, publish privacy checks, and the gate itself. An unavailable diff is an error.
git diff --quiet --no-renames "$1" "$2" -- \
  packages/contracts packages/sdk packages/host packages/iframe-bridge packages/pack-adapters \
  packages/asset-cards packages/blob-store packages/game-repo-template \
  packages/core-release tsconfig.base.json pnpm-workspace.yaml pnpm-lock.yaml \
  services/commit packages/gm-cli/src/commands/publish ':(glob)packages/gm-cli/src/publish-*.ts' \
  packages/gm-cli/src/references.ts packages/gm-cli/src/resolve.ts packages/gm-cli/src/rules.ts \
  packages/gm-cli/src/fork-build.ts packages/gm-cli/src/asset-inventory.ts packages/gm-cli/src/inventory-io.ts \
  packages/gm-cli/src/assets-export \
  packages/gm-cli/src/legacy-publish-rights.ts \
  packages/gm-cli/test/publish-open-games.test.ts packages/gm-cli/test/publish-open-games-fixture.ts \
  .github/workflows/ci.yml .github/scripts/game-contract-changes.sh .github/scripts/game-typecheck.sh \
  ':(exclude,glob)**/*.md' ':(exclude,glob)**/*.mdx' ':(exclude,glob)**/docs/**'
case $? in
  0) exit 1 ;;
  1) exit 0 ;;
  *) exit 2 ;;
esac
