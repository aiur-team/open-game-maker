#!/usr/bin/env bash
# Build the title's castle town and music into public/ (both gitignored). Operator-run: needs assets-local/ and a built
# apps/web/title-town. Ports prototypes/studio-v0/tools/build.sh lines 30–38 (music) and 85–103 (town copy and bundle).
# --public leaves out the Sidetrax tracks (Kevin's personal licence): a public-only build plays MUSIC.title.fallback.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"; WEB="$ROOT/apps/web"; K="${K:-$ROOT/assets-local/packs}"
PY="${PY:-$ROOT/scripts/audio/.venv/bin/python}"
PUBLIC=0; [[ "${1:-}" == "--public" ]] && PUBLIC=1
TC="$WEB/title-town"; OUT="$WEB/public/town"; A="$WEB/public/art"

if [[ ! -d "$TC/models/bake" ]]; then
  echo "apps/web/title-town is not built; run these first:" >&2
  echo "  bash apps/web/title-town/tools/build.sh" >&2
  echo "  node apps/web/title-town/tools/bake.mjs" >&2
  echo "  node apps/web/title-town/tools/poster.mjs" >&2
  exit 2
fi

# music (lib/sound MUSIC): every Kenney Music Loops track, MP3 because iPhone Safari can't decode Ogg
mkdir -p "$A/music"
for f in "$K/kenney-music-loops/1.1/extracted/"{Loops,Retro}/*.ogg; do
  n="$(basename "$f" .ogg | tr 'A-Z ' 'a-z-')"; ffmpeg -loglevel error -y -i "$f" -codec:a libmp3lame -q:a 5 "$A/music/$n.mp3"; done
if [[ "$PUBLIC" == 0 ]]; then
  # Sidetrax title and menu tracks, cut just past their loop ends so the loop points stay sample-accurate
  CAMELOT="$K/sidetrax-loop-pack-15/v1/extracted/Camelot.wav"
  UNDERGROUND="$K/sidetrax-84-retro-music/v1/extracted/Underground.wav"
  if [[ -f "$CAMELOT" && -f "$UNDERGROUND" ]]; then
    ffmpeg -loglevel error -y -i "$CAMELOT" -t 119.9 -codec:a libmp3lame -q:a 4 "$A/music/camelot.mp3"
    ffmpeg -loglevel error -y -i "$UNDERGROUND" -t 134.5 -codec:a libmp3lame -q:a 4 "$A/music/underground.mp3"
  else
    rm -f "$A/music/camelot.mp3" "$A/music/underground.mp3"
    printf '%s\n' 'town: licensed music unavailable; using built-in fallbacks' >&2
  fi
else
  rm -f "$A/music/camelot.mp3" "$A/music/underground.mp3"
fi
# Editor choices are staged privately; source recordings remain intact (Sidetrax permits whole tracks or loops).
EDITOR_FILES=(editor-distance editor-quasar editor-weightlessness editor-cosmic-space editor-painful editor-avalanche)
EDITOR_SOURCES=(
  "$K/sidetrax-pack-02-ambient-music/v1/extracted/Distance.wav"
  "$K/sidetrax-74-soundscapes/v1/extracted/Quasar.wav"
  "$K/pixabay-music-curated/2026-11-03/extracted/zen-meditation-23032217/sergequadrado-weightlessness-213970.mp3"
  "$K/pixabay-music-curated/2026-11-03/extracted/cosmos-22139477/audiocoffee-cosmic-space-138116.mp3"
  "$K/sidetrax-pack-53-flight/v1/extracted/Painful.wav"
  "$K/sidetrax-pack-42-serenity/v1/extracted/Avalanche.wav"
)
for i in "${!EDITOR_FILES[@]}"; do
  target="$A/music/${EDITOR_FILES[$i]}.mp3"
  if [[ "$PUBLIC" == 0 && -f "${EDITOR_SOURCES[$i]}" ]]; then
    ffmpeg -loglevel error -y -i "${EDITOR_SOURCES[$i]}" -codec:a libmp3lame -q:a 4 "$target"
  else
    rm -f "$target"
  fi
done
# Editor action sounds (#1732, features/editor/sfx.ts): Kevin's picks from the review page (2026-12-09); Humble packs are
# private-use only, so a public build has none and the editor stays silent.
mkdir -p "$A/sfx"
SFX_ACTIONS=(drop pickup delete setting confirm undo)
SFX_SOURCES=(
  "$K/humble-audio-card-and-board-games-sfx-and-music/v1/extracted/AUDIO/SFX/In-game SFX/Tile Place/Tile_Place_on_Cardboard_Box/SFX_TABLETOPGAME_Tile_Place_onCardboardBox_001.wav"
  "$K/humble-audio-card-and-board-games-sfx-and-music/v1/extracted/AUDIO/SFX/In-game SFX/Rummikub/Rummikub_Tile_Pull_From_Rack/SFX_TABLETOPGAME_Tile_Rummikub_Pull_fromRack_001.wav"
  "$K/humble-audio-industrial-sound-effects-bundle/v1/extracted/Wood/Small Wooden Clutter Drop 1.wav"
  "$K/humble-audio-industrial-sound-effects-bundle/v1/extracted/Buttons & Switches/Plastic Switch 1.wav"
  "$K/humble-audio-pixel-game-sounds/v1/extracted/Wave/96kHz-24bit/03_Short_Tonal_Sfx/Grp16_HighKey_Bell_Coin_10_Retro_8_Bit_Chiptune.wav"
  "$K/humble-audio-mobile-game-audio-ui-sounds-pack/v1/extracted/Wave/44_1kHz-24bit/Vinyl Scratch (1), UI SFX, MGUSP1.wav"
)
for i in "${!SFX_ACTIONS[@]}"; do
  target="$A/sfx/editor-${SFX_ACTIONS[$i]}.mp3"
  if [[ "$PUBLIC" == 0 && -f "${SFX_SOURCES[$i]}" ]]; then
    ffmpeg -loglevel error -y -i "${SFX_SOURCES[$i]}" -af loudnorm=I=-16:TP=-2 -ar 44100 -codec:a libmp3lame -q:a 4 "$target"
  else
    rm -f "$target"
  fi
done
"$PY" -I -c "import sys; from PIL import Image; im = Image.open(sys.argv[1]); im.thumbnail((1400, 1400)); im.save(sys.argv[2], quality=88)" \
  "$ROOT/prototypes/ui-v0/site/assets/img/logo.png" "$A/logo.webp"

# the castle town: the subset the studio copied, Kenney stand-ins for the Synty particle textures, one bundled script
rm -rf "$OUT"; mkdir -p "$OUT/models"
cp "$TC/index.html" "$TC/city.js" "$TC/rampage.js" "$TC/crowd-path.js" "$TC/earthbound.js" "$TC/fx.js" "$TC/timeline.js" "$OUT/"; cp -r "$TC/vendor" "$TC/fx-variants" "$OUT/"
cp -r "$TC/models/castle" "$TC/models/minidungeon" "$TC/models/monsters" "$TC/models/fx" "$TC/models/sounds" "$OUT/models/"
mkdir -p "$OUT/models/sprites/variants" "$OUT/models/sprites/ufo"
cp "$TC/models/sprites/variants/"ness*.png "$OUT/models/sprites/variants/"; cp "$TC/models/sprites/ufo/"ufo_[abc].png "$OUT/models/sprites/ufo/"
KP="$K/kenney-particle-pack/1.1/extracted/PNG (Transparent)"; [ -d "$KP" ] || KP="$(dirname "$(find "$K/kenney-particle-pack" -name circle_03.png | head -1)")"
cp "$KP/circle_03.png" "$OUT/models/fx/PolygonParticles_Ring_01.png"; cp "$KP/scratch_01.png" "$OUT/models/fx/PolygonParticles_GroundBreak_01.png"
python3 -I -c 'import json, shutil, sys, pathlib
src, dst = map(pathlib.Path, sys.argv[1:3]); dst.mkdir(parents=True, exist_ok=True); m = json.loads((src / "manifest.json").read_text())
m["variants"] = [v for v in m["variants"] if v["set"] in ("house", "tallhouse", "hall", "wide", "shack", "stall")]
for v in m["variants"]: shutil.copy(src / (v["name"] + ".glb"), dst)
(dst / "manifest.json").write_text(json.dumps(m))' "$TC/models/variants" "$OUT/models/variants"
# The bake files go under a content-hash folder, public/town-bake/<hash>/, served immutable (#3003, _headers); the bundle
# and the app's poster URL (vite.config.ts townBake) name that folder, so a new bake is a new URL.
BAKE_FILES=("$TC/models/bake/"*.bin "$TC/models/bake/"*.gz "$TC/models/bake/"*.webp "$TC/models/bake/"*.jpg)
BAKE_HASH="$(for f in "${BAKE_FILES[@]}"; do printf '%s %s\n' "$(basename "$f")" "$(sha256sum < "$f" | cut -d ' ' -f 1)"; done | LC_ALL=C sort | sha256sum | cut -c1-12)"
BAKE="$WEB/public/town-bake"; rm -rf "$BAKE"; mkdir -p "$BAKE/$BAKE_HASH"; cp "${BAKE_FILES[@]}" "$BAKE/$BAKE_HASH/"
node "$TC/tools/bundle.mjs" "$OUT" && sed -i 's#<script type="module" src="city.js"></script>#<script type="module" src="city.bundle.js"></script>#' "$OUT/index.html"
sed -i -E "s#([\"'\`])models/bake/#\\1/town-bake/$BAKE_HASH/#g" "$OUT/city.bundle.js"
if grep -q "models/bake/" "$OUT/city.bundle.js"; then echo "town: unversioned bake path left in city.bundle.js" >&2; exit 1; fi
rm -rf "$OUT/vendor/pixelfx" "$OUT/fx-variants" "$OUT/"{city,rampage,earthbound,fx,timeline}.js "$OUT/crowd-path.js"; find "$OUT/vendor/three" -name "*.js" -delete
echo "built $OUT, $A and $BAKE/$BAKE_HASH"
