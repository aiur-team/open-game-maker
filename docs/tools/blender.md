# Blender (headless)

Offline model, rig and sprite rendering (gm-3d, gm-sprite-forge). Version 4.3 on PATH with `flock`; `gm py setup`
builds the image environment. Heavy runs go in `ogm-heavy.slice` on the host, one editor at a time.

Read this before any ticket that runs Blender. Before your PR, add what you learned to **Learnings**.

## Conventions

- Scripts open one exact input, seed randomness, set units (1 unit = 1 m) and write to an explicit path; run twice and
  the output must not change (gm-3d).
- Convert FBX/OBJ/DAE/BLEND with `scripts/assets/blender_fbx_to_glb.py --normalize --report facts.json`; set
  `--scale` from the pack doc (some packs ship centimetres).
- One Blender process at a time per cell in the sprite pipeline (`run_cells.py`).

## Learnings

- 2026-11-25: two Unreal and two Unity editors plus RAM-backed /tmp froze the NUC and took down the game server; heavy
  editors run one at a time in `ogm-heavy.slice` with big temp data under `~/.cache`.
