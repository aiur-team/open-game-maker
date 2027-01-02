# One editor: what the old one shows, and what replaces it

For its-everdred/open-game-maker#4468, part 1. Checked against the code of January 2, 2027. Paths are under
`apps/web/src/`; `editor/` stands for `features/editor/`.

## Which editor opens before the change

| Build                                                           | Opens                                                                                                       |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| With `editorCategories`, `[]` included                          | the new shell; the old layout while the game loads, without a lease, and while the game has not said so yet |
| Only old panels (`editorPanels`)                                | the old panel editor                                                                                        |
| Nothing declared                                                | the old tools behind the pencil, Scenes, Library, Replay                                                    |
| Imported game that declares nothing                             | the old bar, the chat bubble, the game always live                                                          |
| No build: a playable preview, a concept picture or a scene file | the old tools; placing starts a job for an agent                                                            |
| No build and nothing to show                                    | "coming soon" and the message bar. Not the old editor; it stays as it is                                    |

## Without a replacement

| What                                                  | Who sees it today                                                       | Now                                                                                                          |
| ----------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Replay viewer, `editor/ReplayViewer.tsx`              | Edit, in a build without categories and panels that can take snapshots  | Kept for the same builds, over the game. An open map's buttons stand clear of it                                                                      |
| Scene chips while the game does not start             | Edit with a scene in the address, when the game failed before it loaded | Kept for that case, where Back is at other times: the new scene list needs the game's categories                                           |
| UI library gallery, `editor/UiLibraryPanel.tsx`       | Edit, in a build with old panels and a UI library                       | Not shown. No known build loses it: the one game with a gallery has categories. its-everdred/open-game-maker#1476 brings it back |

## Old panels, tools and buttons

A build that declares categories has each of these in the new shell already. A build without them gets Play and chat, as
the ticket says: the creator asks for the change in the message bar, and the next build can declare categories.

| Old                                                     | File                                                                | In the new shell                                                                                         |
| ------------------------------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Play and Edit, Games, title, "Saved" for screen readers | `routes/game/EditWorkspace.tsx` `EditPlayBar`                       | `editor/shell/TopBar.tsx`, for every build                                                               |
| Undo and Redo                                           | `editor/Tools.tsx`                                                  | `editor/shell/TopBar.tsx`, `editor/tools/scene-steps.ts`                                                 |
| Retry for an arena that did not close                   | `editor/ArenaCloseRetry.tsx` in the old bar                         | the same button in `editor/shell/TopBar.tsx`                                                             |
| Chat bubble, composer of the panel editor               | `routes/game/EditWorkspace.tsx`                                     | the message bar pinned under the shell, for every build                                                  |
| Panels: tuning, visuals, characters                     | `editor/DevPanelHost.tsx`, `DevPanel.tsx`, `DevPanelControls.tsx`   | `editor/slots/controls.tsx`, `editor/settings/SettingsList.tsx`                                          |
| Revert, Save as default                                 | `editor/DevPanelHost.tsx`                                           | `editor/shell/use-controls.ts`                                                                           |
| Panel actions of the game                               | `editor/DevPanelHost.tsx`                                           | `editor/settings/SettingsList.tsx`                                                                       |
| Sounds and music                                        | `editor/DevPanelHost.tsx`, `SlotBrowser.tsx`                        | `editor/slots/sound.tsx`                                                                                 |
| Arena: cards, placed things, Play, Reset                | `editor/ArenaPanel.tsx`                                             | `editor/slots/assets.tsx`, `editor/slots/test.tsx`, `editor/tools/arena-things.ts`                       |
| Light and camera                                        | `editor/EditorChrome.tsx`, light presets                            | `editor/slots/look.tsx`                                                                                  |
| Before and after, side by side                          | `editor/SplitCompare.tsx`                                           | `editor/settings/compare.tsx`, `editor/look/SplitButton.tsx`                                             |
| Placing from the palette                                | `editor/Palette.tsx`, `GizmoOverlay.tsx`                            | `editor/place/`, `editor/slots/assets.tsx`                                                               |
| Select, move, turn, remove, copy                        | `editor/GizmoOverlay.tsx`, `Inspector.tsx`                          | `editor/tools/CanvasTools.tsx`, `editor/properties/ThingProperties.tsx`                                  |
| Painting paths and water, backdrops                     | `editor/GizmoOverlay.tsx`, `terrain-stroke.ts`, `Palette.tsx`       | the open map scene, `editor/map/MapEditor.tsx`; in a scene file without a build, the chat                |
| Snap and grid                                           | the gear of `editor/EditorChrome.tsx`                               | the gear of a category with a canvas, `editor/shell/GridSettings.tsx`                                    |
| Scenes, new scene, drafts                               | `editor/scenes/SceneStrip.tsx`                                      | `editor/slots/scenes.tsx`, `editor/scenes/SceneList.tsx`. A link with `?scene=` opens its map everywhere |
| Scenarios                                               | `editor/scenes/SceneStrip.tsx`                                      | `editor/play/PlayPanel.tsx`, "Go to", while the build plays and can go there                                      |
| Library                                                 | `editor/library/AssetLibrary.tsx`, which could only be looked at    | `editor/place/Catalogue.tsx`; for every game the Assets page in its menu                                 |
| Read only without the lease                             | the old bar, Scenes                                                 | the same tools, switched off, with the reason                                                            |

## By kind of build

| Build                                       | Taken away on purpose                                                                       | Stays                                                                            |
| ------------------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Categories                                  | the old layout during loading and without a lease                                           | everything                                                                       |
| Categories, none with a canvas              | the old canvas over the game, which took taps                                               | the picked card of a test still has its surface                                  |
| Only old panels                             | its panels. The live builds in `packages/contracts/fixtures/live-builds` have categories too | Play, chat, `?scene=` maps                                                       |
| Nothing declared                            | placing app pictures by an agent's job, Scenes, Library, snap                               | Play, chat, Replay, `?scene=` maps                                               |
| Imported game                               | the game that was live without Play                                                         | Play, chat                                                                       |
| No build, with a preview, picture or scene  | placing, moving, removing and lighting by an agent's job                                    | the picture, the message bar; the first build from a preview has its own editor  |
| No build, nothing to show                   | nothing                                                                                     | "coming soon", message bar                                                       |
