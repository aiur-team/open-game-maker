# Luanti desktop spike

Run this on an approved desktop Chromium host. Use disposable worlds and a loopback HTTP server. The result is evidence
for [#1388](https://github.com/its-everdred/open-game-maker/issues/1388). The browser adapter and both packs remain
experimental until the play and restore checks pass. The fixed WASM heap is 2,013,265,920 bytes before browser and
worker overhead. The fixture reports cross-origin isolation, `SharedArrayBuffer`, JSPI, OffscreenCanvas and WebGL2.

## Source pins

| Component | Revision | Luanti game ID or build |
| --- | --- | --- |
| [WASM port](https://github.com/paradust7/luanti-wasm/tree/9d33f63176aa4d46c069274610b148a13b03c00f) | `9d33f63176aa4d46c069274610b148a13b03c00f` | Emscripten 7.0.1 with the port's patches |
| [Engine fork](https://github.com/paradust7/luanti/tree/27e23e447ba6e0d0c67bd9e63aac19c703d1f3c0) | `27e23e447ba6e0d0c67bd9e63aac19c703d1f3c0` | Luanti 5.18.0 |
| [Mineclonia 0.124.1](https://codeberg.org/mineclonia/mineclonia/src/tag/0.124.1) | `7410cf18a231b4dd094bd90dc534951ef17b4275` | `mineclonia` |
| [VoxeLibre 0.92.4](https://git.minetest.land/VoxeLibre/VoxeLibre/src/tag/0.92.4) | `a5078bab2efbc8a670b8b10c290ade73aa87be6a` | `voxelibre` |

Both game releases list Luanti 5.10 as the minimum and exclude the `v6` map generator.
[Mineclonia release metadata](https://content.luanti.org/api/packages/ryvnf/mineclonia/releases/),
[VoxeLibre release metadata](https://content.luanti.org/api/packages/Wuzzy/mineclone2/releases/),
[Mineclonia game configuration](https://codeberg.org/mineclonia/mineclonia/src/tag/0.124.1/game.conf),
[VoxeLibre game configuration](https://git.minetest.land/VoxeLibre/VoxeLibre/src/tag/0.92.4/game.conf).

Both pinned legal notices declare GPL-3.0-or-later for code and CC BY-SA 3.0 as the default for media. The Pixel
Perfection textures have CC BY-SA 4.0 terms, the main menu images use CC0, and the armor trim models use CC BY 4.0.
Individual notices list additional terms and authors. For example, both `mobs_mc` manifests name GPLv3 models and
CC BY-SA 4.0 textures alongside files under other terms. Keep `LEGAL.md`, `LICENSE.txt`, `CREDITS.md` and per-mod
notices with each game. For any publication, record per-file terms and attribution and retain the corresponding
source, patches, build recipe and dependency notices for the exact engine artifact served.
[Mineclonia legal notice](https://codeberg.org/mineclonia/mineclonia/src/tag/0.124.1/LEGAL.md),
[VoxeLibre legal notice](https://git.minetest.land/VoxeLibre/VoxeLibre/src/tag/0.92.4/LEGAL.md),
[Mineclonia mob media notice](https://codeberg.org/mineclonia/mineclonia/src/tag/0.124.1/mods/ENTITIES/mobs_mc/LICENSE-media.md),
[VoxeLibre mob media notice](https://git.minetest.land/VoxeLibre/VoxeLibre/src/tag/0.92.4/mods/ENTITIES/mobs_mc/LICENSE-media.md).

## Stage the sources and packs

Use Bash, Git, GNU tar and Zstandard. The commands stage packs from local pinned Git trees. Keep the scratch directory
and resulting files off the repository and any public host.

```bash
set -euo pipefail
ogm="$(git rev-parse --show-toplevel)"
spike="$(mktemp -d "${TMPDIR:-/tmp}/luanti-desktop.XXXXXX")"
patches="$ogm/packages/sdk/src/shim-luanti"
port_rev=9d33f63176aa4d46c069274610b148a13b03c00f
engine_rev=27e23e447ba6e0d0c67bd9e63aac19c703d1f3c0

cd "$spike"
git clone --no-checkout https://github.com/paradust7/luanti-wasm.git port-baseline
git -C port-baseline switch --detach "$port_rev"
git -C port-baseline worktree add --detach "$spike/port-solo" "$port_rev"
git clone --depth 1 --branch 0.124.1 https://codeberg.org/mineclonia/mineclonia.git mineclonia
git clone --depth 1 --branch 0.92.4 https://git.minetest.land/VoxeLibre/VoxeLibre.git voxelibre

mkdir packs
stage_pack() {
  local id=$1 expected=$2
  test "$(git -C "$id" rev-parse HEAD)" = "$expected"
  test -z "$(git -C "$id" status --porcelain=v1)"
  git -C "$id" archive --format=tar --prefix="luanti/games/$id/" "$expected" \
    | zstd -q -3 -T1 > "packs/$id.pack"
}
stage_pack mineclonia 7410cf18a231b4dd094bd90dc534951ef17b4275
stage_pack voxelibre a5078bab2efbc8a670b8b10c290ade73aa87be6a

for id in mineclonia voxelibre; do
  zstd -dc "packs/$id.pack" | tar -tf - > "$id.files"
  awk -v prefix="luanti/games/$id/" 'index($0, prefix) != 1 { exit 1 }' "$id.files"
  for entry in game.conf LICENSE.txt LEGAL.md CREDITS.md mods/; do
    grep -Fxq "luanti/games/$id/$entry" "$id.files"
  done
done
git --version
zstd --version
wc -c packs/*.pack
sha256sum packs/*.pack
```

With Git 2.55.0 and zstd 1.5.7, two independent runs each produced the same bytes. Mineclonia was 21,218,053 bytes
and VoxeLibre was 79,180,002 bytes. Record the sizes and digests from the operator's own build and keep each world
associated with its game ID and source revision.

## Build and stage each fixture

Use the Ubuntu 22.04 toolchain from the [pinned Dockerfile](https://github.com/paradust7/luanti-wasm/blob/9d33f63176aa4d46c069274610b148a13b03c00f/Dockerfile).
The untrimmed baseline retains the upstream TLS and proxy code inside the WASM. Run it on loopback for the comparison.
The solo build removes the TLS and proxy path and retains in-process UDP loopback for single-player.

Run the following from the same Bash session. Keep the wrapper on the NUC. Set `heavy=()` on a dedicated host with
room to build. Build and test Mineclonia on the baseline first. Continue to the solo comparison and VoxeLibre if
desktop boot and play pass.

```bash
heavy=("$HOME/.local/state/ogm/scratch/heavy-run.sh")
build_fixture() (
  local variant=$1
  cd "$spike/port-$variant"
  if [ "$variant" = solo ]; then
    git apply "$patches/port-solo.patch"
  fi
  "${heavy[@]}" ./fetch_sources.sh
  test "$(git -C sources/luanti rev-parse HEAD)" = "$engine_rev"
  test "$(git -C sources/webshims rev-parse HEAD)" = 10e51e9432d7f28fd0c446042536122c7eef88e5
  git -C sources/luanti apply --unidiff-zero "$patches/port-integrity.patch"
  git -C sources/luanti apply "$patches/port-exit-save.patch"
  if [ "$variant" = solo ]; then
    git -C sources/webshims apply "$patches/webshims-solo.patch"
  else
    git -C sources/webshims apply "$patches/webshims-baseline.patch"
    node "$ogm/ops/luanti-spike/check-baseline-proxy.mjs" sources/webshims/src/emsocket/proxy.js
  fi
  "${heavy[@]}" bash -c 'time -p ./build_all.sh'

  local site="$spike/site/$variant"
  mkdir -p "$site/runtime" "$site/packs" "$site/sdk"
  cp build/luanti/bin/luanti.{js,wasm} "$site/runtime/"
  local build_digest
  build_digest=$(cd "$site/runtime" && sha256sum luanti.js luanti.wasm | sha256sum | cut -d ' ' -f 1)
  printf '%s\n%s\n' "$variant" "$build_digest" > "$site/runtime/build.txt"
  cp build/fsroot.tar.zst "$site/packs/base.pack"
  cp "$spike"/packs/*.pack "$site/packs/"
  cp "$ogm"/ops/luanti-spike/{index.html,spike.mjs} "$site/"
  (cd "$ogm" && pnpm --filter @gm/sdk exec esbuild dist/shim-luanti/index.js \
    --bundle --format=esm --platform=browser --outfile="$site/sdk/index.js")
  wc -c "$site"/runtime/luanti.wasm "$site"/packs/*.pack
  sha256sum "$site"/runtime/luanti.wasm "$site"/packs/*.pack
)

cd "$ogm"
"${heavy[@]}" pnpm --filter @gm/sdk build
build_fixture baseline
# After the first desktop boot/play passes:
# build_fixture solo
```

The fixture binds the SDK callbacks before loading the classic engine script and passes the canvas through `Module`.
Its `emloop_ready` callback reads the current heap globals and initializes the baseline socket shim without configuring
a proxy. The baseline patch keeps UDP proxy activation off when both proxy URLs are empty, so idle local UDP sockets
can wait for datagrams. The staged build marker identifies the variant and contains a digest of the staged JS and WASM.
Restore requires that engine build identity, so keep the staged runtime used to create each save. Filesystem, pack,
restore, archive, first-frame and exit callbacks go through the SDK. The fixture uses memory storage, which bypasses
volume and OPFS callbacks. The upstream launcher has inline handlers and probes external proxies. This fixture loads
the engine directly under a same-origin CSP. Its smoke path excludes the terminal, screenshot and disk-usage commands.
Confirm Emscripten, SDL input and worker behavior during the host run.

## Serve the static fixture

Serve only the staged `site` directory. The following local Node server applies isolation to documents and worker
scripts, constrains connections to the same origin, and sends the WASM MIME type.

```bash
node --input-type=module - "$spike/site" <<'JS'
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';

const root = resolve(process.argv[2]);
const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm' };
createServer((request, response) => {
  try {
    const path = resolve(root, '.' + new URL(request.url, 'http://127.0.0.1').pathname);
    if (!path.startsWith(root + sep)) throw new Error('Outside the spike directory');
    const stat = statSync(path);
    if (!stat.isFile()) throw new Error('Not a file');
    response.writeHead(200, {
      'Content-Type': types[extname(path)] ?? 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': 'no-store',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; frame-ancestors 'self'",
    });
    createReadStream(path).pipe(response);
  } catch {
    response.writeHead(404).end();
  }
}).listen(43174, '127.0.0.1');
JS
```

## Record the desktop proof

1. In desktop Chrome with a fresh profile, open `http://127.0.0.1:43174/baseline/index.html`, choose
   **Mineclonia**, leave the restore field empty and press **Start**. Record browser version, all five reported
   features, build time, first-frame time and the time the world first becomes playable. The first frame must appear
   within 30 seconds with a cold cache. Use Chrome Task Manager to record peak memory over the first ten minutes
   in a separate, uninterrupted play session.
2. Walk, dig, place a recognizable block pattern, craft a wooden pickaxe and open inventory. Record play failures
   and median and 1% low browser-presented frame rates from a Performance recording during a representative
   minute of play. Stop if the baseline fails desktop boot or play.
3. After five minutes of play, record position, inventory and the built pattern. Press Escape until the pointer is
   released, use **Save and exit** and record the reported archive size. Wait for the file, reload, select the
   downloaded `.luanti-save` and press **Start** with the same game. Verify position within one node, the inventory
   and the edited terrain. Continue until the world completes a day/night cycle and the player travels 500 nodes.
   After 30 cumulative minutes of play, repeat the save and verification. Choose the other game with the first
   game's saved file and verify that launch rejects the mismatch. This checks the clean-exit path. Treat a live
   snapshot as a separate check requiring verified native pause and flush.
4. Stop the Node server, run `build_fixture solo` in the same Bash session, and restart the server. Open
   `http://127.0.0.1:43174/solo/index.html`, repeat steps 1–3 with a fresh Mineclonia world, and confirm in
   DevTools Network that the runtime uses only local artifacts and never opens a WebSocket or WebTransport
   connection. Record the solo boot and archive results and any distinction from the baseline.
5. On the same solo engine build, select **VoxeLibre** and repeat steps 1–3 with its own fresh world and file.
   Record frame time, memory, gameplay, restore and mapgen differences. Test Safari and Firefox with the same
   fixture and record feature failures or observed behavior. Phone and multiplayer remain gated.
6. Once an isolated OGM frame and binary-save route are available, repeat the solo boot with and without frame
   isolation permission, then leave after **Save and exit**, reopen from another permitted desktop Chromium
   session and verify that position, inventory and terrain survive. Check that unsupported browsers fail before
   loading the engine and that a failed pack, damaged save or incompatible revision cannot launch. Record any
   failed or blocked gate rather than declaring support from the standalone fixture.

Close the browser tabs and stop the Node server after collecting the measurements. Keep only sanitized evidence in
the issue. Report each game, build variant and save path separately.
