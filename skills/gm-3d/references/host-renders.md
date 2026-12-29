# Where 3D jobs run

Two hosts render. The NUC (12 cores, 31 GB, no usable GPU) holds the packs and runs every worker. It also hosts game
servers other people play on. The PC (RTX 4080, `everdred@100.89.62.105`) is the render studio. Only the Executor runs
jobs there.

## NUC: CPU jobs a worker may run

- Wrap every Blender, Unity or Unreal job:
  `systemd-run --user --slice=ogm-heavy.slice -p OOMScoreAdjust=800 --wait --pipe blender -b --factory-startup
  --python-exit-code 1 --python job.py -- <args> < /dev/null`. The slice caps the group at 12 GB, so an overrun kills
  our job, not Zomboid.
- Check `free -g` before you start. Keep at least 8 GB of memory plus swap free. Run one heavy editor or render at a
  time, and close it when done. Put big scratch under `~/.cache`; `/tmp` is RAM-backed.
- Engines: `BLENDER_WORKBENCH` for silhouettes, clay, wireframe and scoring (seconds per frame). `CYCLES` on the CPU for
  review frames: keep samples at 32–64 with denoising, and `threads` at 6 at most. EEVEE needs a GPU context and fails
  or falls back on the headless NUC, so don't use it there.
- `nice -n 10` for long batches. A batch writes a resumable jobs file (`check_glb.py --jobs`, `run_cells.py`), so a
  killed run continues where it stopped.

## PC render studio: an Executor host step

The PC renders GPU Blender (Cycles with OptiX), Unity and Unreal pack stills, turntables and trailers. Installs and pack
projects live in `~everdred/ogm-render/`. The rules (creator, 2026-11-25):
- Headless renders only. No Claude session, aiur work or services run there for game work.
- Every GPU job goes through `~/.local/bin/gpu-run <cmd>`. It refuses below 4 GB of free VRAM or while a game is
  running (exit 75 means retry later). A game guard kills our job when someone starts a game.
- Nothing on the PC is deleted without the creator's OK.
- A worker never SSHes in. It **stages** the render as a spec (format in the docstring of
  `scripts/assets/render_spec.py`): the pack id, the scene or `.blend`, the camera (position, target, focal length or
  ortho scale), the resolution, the frame range and fps, the engine and samples. `render_spec.py check spec.json` must
  pass before the spec goes in the ticket. The Executor runs `render_spec.py run spec.json`: it renders in chunks
  through `gpu-run`, keeps finished frames on a rerun, exits 75 when `gpu-run` refuses, copies the frames back to
  `assets-local/review/pack-renders/<id>/`, encodes a sequence to a gated MP4 and writes `card.json`. An edited spec
  renders into a new job folder. `run` fails a missing, extra, wrong-size or truncated frame and a video off the gates.
- Engine flags the Executor uses:
  - Blender: `blender -b <file> --python-exit-code 1 --python render.py`, with
    `cycles.device = 'GPU'` and OptiX picked in the script. `gpu_bake_rig.py` exits instead of falling back to the CPU.
  - Unity: `-batchmode -quit -executeMethod <Class.Method> -logFile -`. Leave out `-nographics`, which disables
    rendering.
  - Unreal: Movie Render Queue with `-game -LevelSequence=<path> -MoviePipelineConfig=<path> -RenderOffscreen
    -Unattended -log`.

The PC has hard-frozen in long Unreal renders (2026-11-26). Split a long render into chunks that each write their
frames, so a freeze costs one chunk.

## Video gates (both hosts)

Render PNG frames and encode them locally with FFmpeg: `ffmpeg -framerate 30 -i f_%04d.png -c:v libx264 -pix_fmt yuv420p
-movflags +faststart out.mp4`. Then check the result with `ffprobe`: codec h264, `yuv420p`, the expected width, height
and duration, and `moov` before `mdat` (that is what `+faststart` does). The one phone-safe profile and level: `gm-verify`.
