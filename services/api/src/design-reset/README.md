# Instance count reset

`POST /api/v1/games/:gameId/branches/:branch/editor/instance-count/reset` atomically restores the membership of
prefab-scoped `count` control with `semantics: instances`. A game editor sends `baseRev`, `leaseToken`, `sessionId`,
`groups` (each with `controlId`, `prefab`, and the complete set of differing `entityIds`), and optional ordinary `resets` (reset commands). The
server verifies the manifest, revision and lease, derives patches from authoritative build and transaction history, and
broadcasts the resulting transaction. The response contains `transaction`, the resulting `doc`, and `inverseCommands`;
use those commands with the transaction's inverse patches for undo and the original commands and patches for redo.
Do not replay a structural reset after a conflicting revision or build change without obtaining a new reset.

A stale revision, changed membership, or history that cannot restore a member without losing edits returns 409; a
non-prefab or non-instance count control or invalid ordinary reset returns 422; a lost lease returns 423. No transaction
is written on failure. One request handles multiple disjoint prefab groups and value resets atomically; overlapping entity IDs are rejected.
