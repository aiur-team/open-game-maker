# Changes from pbakaus/impeccable@d41d9860b0094dcb68030657da63461212835aaa

- impeccable/SKILL.md: add provenance and worker front matter; describe the preinstalled engine and degraded path.
- `impeccable/scripts/impeccable` and `impeccable/scripts/impeccable.cmd`: fail immediately when `IMPECCABLE_BIN` is unavailable instead of searching or downloading an engine; disable telemetry and update checks, blackhole update and account endpoints, and reject login, health, live, live-* and generate for workers; catalog rolls and card images remain available with tracking off.
- `impeccable/reference/extract.md`, `harden.md`, `optimize.md`: remove trailing whitespace.
- `NOTICE` (this set's, not upstream's): carries upstream's credit for `reference/ios.md` and `reference/android.md`.
- `impeccable/agents/openai.yaml`: format with the repository formatter.
