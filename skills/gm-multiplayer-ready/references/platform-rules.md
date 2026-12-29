# Multiplayer platform rules

- No agent-written game code runs on the server; rooms relay and the seats simulate (Kevin, 2026-11-05).
- Netcode is platform work in the SDK and rooms, never inside one game. Authority modes are pluggable: today
  per-seat and host; host prediction with reconciliation and deterministic rollback belong in the same layer when a
  game needs them (Kevin, 2026-11-05).
- Each seat gets its own view: its own board large, a partner's small, its own camera and HUD; hidden data never
  reaches a seat that should not see it (`view(recipient)` in the skill) (Kevin, 2026-11-05).
- The room lets nobody new into a running per-seat match, because every page waits for every seat. A friend who opens
  the link meanwhile waits until it ends, so call `requestEnd(epoch)` as soon as the result shows (core #3875).
- A reward in a room is two facts: who has earned it, and who has received it. Keep both by event id, so a repeated message
  or a rejoin pays once. Decide what a player gets for something that happened while they were away, and test a drop just before
  and just after the reward is given (idea from `coop` in ndragun92/gamedev-craft, MIT).
- When the owner enters edit mode in a shared session, play pauses for that session; watchers see the changes as
  they happen but cannot edit (spec v0.4, v0.5 decisions).
- A player who opens an invite link gets the app's room panel (players, Ready, Start, Exit) over the game until the
  match starts. A game with its own lobby sets `"lobbyInGame": true` in `gm.manifest.json` and gets no panel. It must
  then open that lobby itself as soon as `gm.net.inRoom` is true, a link included, with `setReady`, `requestStart` and
  `leaveRoom` in it (core #3865).
