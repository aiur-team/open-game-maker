# Catalogue player previews

Run the web Vite development server and open `/review/catalogue-players/` with query parameters identifying a real, accessible catalogue media URL. The preview entries use the same exported Glass components as the application; no asset files are embedded here.

- Animation: `kind=animation`, `source`, `clip`, `duration`, and optionally `rig` for a compatible hero model.
- Audio: `kind=audio`, `source`, and optionally `second` for A/B.
- To exercise audio selection, repeat `candidate=<title>|<media URL>|<seconds>` with accessible real tracks.
- Model: `kind=model` and `source`.
- To pose a compatible model, add `idleSource` and `idleClip` for a real animation library.
- To exercise model selection, repeat `related=<title>|<thumbnail URL>|<model URL>` with accessible real media.
- For glTF files with separate resources, repeat `resource=<relative path>=<media URL>` for each declared buffer or texture.
- Map: `kind=map` and a high-resolution image `source`.
- Sprite sheet: `kind=sheet`, `source`, `columns`, `rows`, `frames`, `fps`, and optionally the frame width-to-height ratio as `aspect`.

`title` optionally supplies the accessible asset name, and `license` supplies the animation or model badge. These entries are local development previews; visual acceptance still requires the real catalogue screen and the approved artboards.

Add `frame=1` (and optionally `subtitle`) to preview the shared detail frame around a player. Its callbacks report the action in the preview page; the real screen owns navigation and the flag flow.
Add `capture` and call `window.__frame(seconds)` to settle animation, model or sprite playback at a chosen time.

- Editor picker: `kind=editor-picker`, `assetKind=animation|music`, repeat `asset=<id>|<title>|<media URL>|<seconds>|<clip>|<thumb URL>|<pack>`, and `current=<id>`. Add `sheet=1` (and `bg=<image URL>`) to place it where the editor mounts it.
