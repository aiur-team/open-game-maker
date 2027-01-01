# OGM Glass

The app-wide design system for the Monday 2026-11-30 redesign (core #1428, design ticket #1411, components #1449).

- **Design canvas:** https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM (Claude Design, current Design type). Pages: System, Entry & account, Home & New Game, Make & play, Review & activity, Settings, resources & Admin, Future, Landscape & desktop, Choices for Kevin, Developer console, Game access, Catalogue, New Game, Approved, building, Pending review, Tasks & review scopes. Each artboard title carries its status: existing, Monday or future.
- **Tokens:** [tokens.json](tokens.json). **Reference CSS:** [glass.css](glass.css), the stylesheet every artboard uses; port its classes to shared React components in `apps/web/src/components/` (core #1449).
- **Glass or flat:** [glass-or-flat.md](../../../skills/gm-glass/references/glass-or-flat.md) in the `gm-glass` skill, which parts get glass and which stay flat.
- **Components:** [components.md](components.md). **Screens and tickets:** [screens.md](screens.md).
- **Runnable prototype:** [`prototypes/ogm-glass/`](../../../prototypes/ogm-glass/), every artboard as standalone HTML (open `index.html`).
- **Renders:** every artboard as a still in `assets-local/review/design-ogm-glass/` (host only, not committed).

## Look

Night ground with four slow drifting glows (the shipped `GlowBackdrop`). Glossy glass orbs and pills with a hard top-half highlight and translucent panes. Each context uses one accent for its interactive elements; chat uses blue. Fredoka display over Nunito body, the Oct 31 prototype palette (Gruvbox stays retired). It extends `apps/web/src/tokens.css`; nothing there is renamed.

**Themes (core #2489):** dark is the default, with subtle glows. Sunrise puts milk glass and plum ink over an apricot ground, and Prism uses lavender with more translucent panes. In `tokens.json`, `themes.light` overrides base tokens on `[data-ogm-theme='light']`; Prism inherits those overrides and adds its palette on `[data-ogm-theme='prism']`. A theme may only override tokens the base defines (the generator refuses others); card surfaces (`GlassPane surface`, `ogm-surface-card`) switch through `glass-card-fill`. The light block in `apps/web/src/tokens.css` maps the older page tokens. Settings sets the theme on `<html>`, and `public/theme-init.js` applies the saved one before first paint.

This is OGM's chrome only. Dusk Helm's pixel UI and any game's own art are separate scopes.

## Navigation (first principles)

1. **One corner.** In the pass 2 games-list design (#1663, awaiting review), one hamburger menu orb sits at the top right with a progress ring and an orange count of open reviews. The resources chip (Minerals and Gas) sits inside the menu. Logo (GM mark) top left goes home. The title screen has no menu orb.
2. **One menu.** The orb opens one sheet; Reviews opens a list grouped by game containing review rounds, picks, and creator Commands; its orange count shows the open items. Activity remains reachable from the same menu. On every screen everybody gets the same menu with the rows they may use; on the games list a player's holds Report a bug, Settings and Sign out (#3827). In play, Escape and the orb open the pause menu, also while the game loads: Resume, Leave, Restart, then the orbs Sound, Edit, Report a bug and More. More holds the game's own pages, Share, Join and Invite, and until the game runs also the account; no Versions, Releases, Catalogue, resources, Download or Ask for a change (#3827). The editor's menu starts with Play, Tasks and the game's tools; its More holds Share, Invite and the account. Sign out is always the last row.
3. **Agents show themselves.** While agents work, the activity banner sits under the corner and opens Activity; Activity opens each ticket's chat and the build order. Play view hides the banner and all chrome except the glass menu orb (core #688).
4. **One settings page.** Account row, sound, display and controls, voice, resources, on one scroll. The old Settings tabs (Energy, Credits) and the separate Energy screen fold into it; credits belong to each game and live in its pause menu (#2160). Admin collapses its eight sections to four tabs: People (members, invites, roles, early access), Resources (allocations, budgets), Work (all agents, links to the aiur dashboard), Intake.
5. **One conversation.** Executor chat, editor chat, build chat, ticket chat, bug report chat and the New Game interview share a conversation and AiurComposer. Keep the plus for attachments and Send inside the composer. The microphone opens the voice choices wherever both dictation and two-way voice are available. Review notes use the same composer.

## Rules carried from Kevin

- Chat uses one blue accent. Within any context, interactive elements share one accent; distinguish states with shape, icon or opacity.
- Standalone buttons and form surfaces have thin glass borders, lighter at the top and bottom and darker at the sides, with a soft shadow. Buttons inside a form have no border or shadow.
- Icon buttons carry no visible label; words go in `aria-label`. On-screen game controls are OGM's host layer and always icons (core #1394).
- No taglines, captions or helper sentences. The only explanatory sentence in the design is the limit-reached sheet, which must say when agents return and that play and hand edits stay free.
- Never stretch images: covers use `object-fit: cover` at a fixed aspect, frames are 9-slice.
- Seamless transitions: the live layer stays rendered under a sheet; only the top layer fades.
- Real screens first: the shipped play/edit menus (#1326) are the base of the pause and edit menus; the prototype's spotlight, glows, option tiles and round New game button stay.

## Open items for implementers

- **Gas icon:** Kevin named aiur's "green rocky" SVG; aiur main (2026-11-26) has only the blue mineral (`src/priv/static/claude-token.svg`, which aiur maps to Codex) and an orange blob (`codex-token.svg`, mapped to Claude). The design uses a stand-in green rock; swap it when the real file is found or made in aiur.
- **Allocations:** the invite and Resources screens show where per-user Minerals and Gas allowances go; the numbers are unanswered (voice decisions §8). Label any estimate as an estimate.
- **Build order lanes:** aiur's prototype uses Documentation/Frontend/Backend/Infrastructure; OGM shows its role lanes (Setting, Art, Gameplay, Sound). Edges clear only from the GitHub outcome, as aiur's manifest requires.
