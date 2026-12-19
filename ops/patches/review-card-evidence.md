# Review card evidence

The host Review tab reads `assets-local/review/pr-looks/<round>/card.json`. For a creator round, add the ticket repository,
number, feedback permalink, and one exact quote and response per ask. For a screen with an approved state, run
`gm check approved-state --out <dir>` on the clean, built round head. Copy each resulting comparison PNG and its
adjacent `.png.json` receipt into the card folder.

```json
{
  "repo": "its-everdred/open-game-maker",
  "ticket": 3183,
  "creator_feedback": {
    "source": "https://github.com/its-everdred/open-game-maker/issues/3183#issuecomment-123",
    "answers": [{ "quote": "<exact words>", "response": "<what the round shows>" }]
  },
  "approved_screen": "battle-hud",
  "approved_candidate_head": "0123456789abcdef0123456789abcdef01234567",
  "approved_comparison": "battle-hud-390x844.png"
}
```

Use a list of comparison paths when the approved screen has multiple viewports or moments. A comparison captured
before the lock existed uses `approved_comparison_source` for the earlier approval permalink and
`approved_comparison_note` to name the specific moment it shows.

`gm review card-check <card.json> --games-root <Open-Games checkout>` verifies the quotes against the linked
ticket's issue body or owner comment and resolves active locks from the checkout's `origin/main`. The ticket, game,
screen, and changed files on the linked game PR can identify locks even when the card leaves out `approved_screen`.
Each receipt names its approved decision, original capture, candidate head, PNG digest, and checked elements. The Executor reads the current ticket thread to confirm
the latest free-form requests and checks each answer against the media before relaying. Return a round with an
unanswered ask to its worker on the same ticket. Relay a new verdict headed `## Creator feedback` with one quoted
bullet per note so later rounds can verify it automatically.

## Install on the relay host

After this PR merges and the stack CLI has been rebuilt, wait for the relay builder to be idle. From the core
checkout, stage and validate the patch against the installed builder.

```sh
review_patch="$PWD/ops/patches/review-card-evidence.patch"
review_scratch="$HOME/.local/state/ogm/scratch"
review_stage="$(mktemp -d)"
cp -p "$review_scratch/review-all-build.py" "$review_stage/" &&
  patch --dry-run --fuzz=0 -d "$review_stage" -p0 -i "$review_patch" &&
  patch --fuzz=0 -d "$review_stage" -p0 -i "$review_patch" &&
  python3 -m py_compile "$review_stage/review-all-build.py" &&
  cp -p "$review_scratch/review-all-build.py" "$review_stage/review-all-build.py.before" &&
  cp -p "$review_stage/review-all-build.py" "$review_scratch/review-all-build.py.new" &&
  mv "$review_scratch/review-all-build.py.new" "$review_scratch/review-all-build.py" &&
  { test -e "$review_scratch/review-card-evidence-since" || touch "$review_scratch/review-card-evidence-since"; }
```

Cards staged before the first install become subject to the check when updated or when they carry evidence fields.
Pack-watch cards continue through their existing check. On the next relay build, a refused card logs
`REVIEW-EVIDENCE-REFUSED` with the card key. Inspect `review-all/review.json` and open a valid review in the Review
tab. Confirm the quote/response rows and approved/current stills appear before the voting media. The comparison
sheet serves as review evidence and has no vote of its own. Revert the builder using the staged `.before` copy
while the relay is idle if rollback is needed.

For `gm review post`, attach each sheet as an ordinary `still` with a `file:` ref and the adjacent receipt in the
game workspace. Use `--screen <id>` when the track and build scenario do not name the screen. The CLI also checks the
ticket and changed files against the game decision inventory before uploading media.
