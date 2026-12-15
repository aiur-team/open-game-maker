# Published Play links in the host review relay

The review relay builds the Review tab from its host-local `review-all-build.py`.
The patched builder uses the app's published release pointer to verify the game PR's merge is part of the current
build. The relay checks the card's requested scenario at that build's commit
and sends the unpinned app Play URL to the existing WebKit gate. A workspace
preview can play when the PR is open or the released commit is confirmed to
predate the merge, and the URL matches the game's ticket and scenario. An
open PR can use a scoped app build link when the workspace preview is unavailable.

## Install on the relay host

After this PR merges, wait for the relay builder to be idle. Run from the core
checkout containing the patch. Keep the original builder for rollback.

```sh
review_patch="$PWD/ops/patches/review-card-live-play.patch"
review_scratch="$HOME/.local/state/ogm/scratch"
review_stage="$(mktemp -d)"
cp -p "$review_scratch/review-all-build.py" "$review_stage/" &&
  patch --dry-run --fuzz=0 --ignore-whitespace -d "$review_stage" -p0 -i "$review_patch" &&
  patch --fuzz=0 --ignore-whitespace -d "$review_stage" -p0 -i "$review_patch" &&
  python3 -m py_compile "$review_stage/review-all-build.py" &&
  cp -p "$review_scratch/review-all-build.py" "$review_stage/review-all-build.py.before" &&
  cp -p "$review_stage/review-all-build.py" "$review_scratch/review-all-build.py.new" &&
  mv "$review_scratch/review-all-build.py.new" "$review_scratch/review-all-build.py"
```

If the dry run fails, reconcile the patch with the current host builder before
installation. To roll back while the relay is idle, copy the retained
`review-all-build.py.before` to `review-all-build.py.new` in the relay scratch
directory, then rename it over the builder.

## Verify on the next relay build

Open `review-all/review.json` in the relay scratch directory. Find an open
PR-look card with a scenario and a game PR known to be on the current release.
After its WebKit check passes, confirm its only Play destination is
`/g/<id>/play?scenario=<name>`. The card should have no second Play button or
build pin, and opening the button as the owner on the tailnet preview should
start the named scenario. Check a card awaiting publication with an active
workspace preview and confirm its `/live/<slug>/<ticket>?scenario=<name>` still
plays. Check an app-flow card and confirm it opens the expected app screen.
