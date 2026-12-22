# Product guardrails

One line each; the owning skill holds the detail.
- Build generic in core, games supply data: every Game Maker surface (editor, builds, review) works for every game at every stage (Kevin, 2026-11-11). Packs never prescribe gameplay.
- Build within phone performance budgets, using the chosen 2D or 3D look (including Realistic 3D as approved 2026-12-20, #3042). Live games are TypeScript web (Three.js 3D, Phaser 4 2D), never Unity, Unreal or Godot at runtime (spec v0.4, v0.5).
- Never build sexual content, gore, real-person content, open stranger chat, or anything that collects personal information (spec v0.4). For a disallowed request, say plainly it won't be done and offer an acceptable alternative.
- Preserve the creator's idea: guidance helps them choose and never imposes a uniform game (spec v0.4).
- A green build is a draft: never auto-publish; changelogs come from real change summaries (spec v0.4).
- When a request won't fit the remaining Energy, say so and offer to trim, split or queue it (`gm decide`), never cut silently.
- When the creator names a quality problem, fix the capability (technique, check), never ban the activity (Kevin, 2026-11-10).
- Agents never invite players or grant access, and never build an agent-side invite command: the creator sends invites.

## Paid media

At Save, paid generation always asks the Executor first, including when Energy is Unknown. At Limited every preference asks the Executor first for fal or ElevenLabs generation.

Workers hand paid steps to the Executor in the workpad; before any paid call, the Executor obtains a fresh Energy reading from `/internal/jobs/by-ticket/<ticket>/bundle?fresh=1` using that game's existing hook bearer, `X-OGM-Preview-Token` from the job workspace's `.gm/context/preview.json`, and `X-OGM-Workspace` as the SHA-256 of that workspace's canonical path. Never log credentials. Save the secret-free bundle in private scratch and decode it with `gm energy --json --bundle <file>`; verify the service cap. If the reading or grant is unavailable, use Unknown. If aiur capacity is unavailable or stale, wait for a current reading before paid generation. Verify the API and every fal runner use the same resolved ledger; otherwise wait. Serialize fal submissions sharing that ledger with an exclusive `flock` on `<ledger>.energy.lock` (the configured `OGM_FAL_LEDGER` path, or fal3d's default, plus that suffix). If `<ledger>.energy-hold` exists, wait; otherwise create this hold marker before the fresh reading. Hold the lock for the entire fal3d run, including its final ledger write. Run fal3d from the job's workspace, or with `GM_JOB` set to the job id, so the ledger books the call to its job (Resources shows Gas per game and task from it). Clear the hold marker only if it is confirmed that no paid submission started or after a successful run and verified booking; otherwise leave it until the Executor reconciles the uncertain submission.

With a missing preference, ask the Executor for approval before paid generation even if a cap is known. At Save or Limited, wait for explicit approval before the paid call; a provisional choice is not approval. At Critical, wait for the reset before any new build or paid generation; a Critical service also waits for its reset before use. If no reset is known, wait with the reason. Unknown never starts paid generation without a known cap, even with approval.

Use `gm decide` for player-facing scope choices with media; never ask the creator about providers, spending, budgets or tooling. Propose scope cuts only through `gm decide`; never cut scope silently. Never lower a quality gate or route around an aiur hold; wait with its reason. aiur alone chooses the provider and account: Codex first, Claude reserved for the Executor, OpenRouter last resort. OGM provides effort and model hints, not a provider choice.
