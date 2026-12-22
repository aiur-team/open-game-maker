#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -ne 2 ]; then
  printf 'Usage: %s <patched-source> <build-directory>\n' "$0" >&2
  exit 2
fi
source_dir=$(realpath -e -- "$1")
build_dir=$(realpath -m -- "$2")
script_dir=$(dirname "$(readlink -f "$0")")
revision=7b4c5109286229b9b08b2a63f07909e38489d259

if [ "$source_dir" = / ] || [ "$build_dir" = "$source_dir" ] || [[ "$build_dir" = "$source_dir/"* ]]; then
  printf 'OpenRCT2 build directory must be outside the source tree.\n' >&2
  exit 1
fi
if ! mkdir -- "$2"; then
  printf 'OpenRCT2 proof requires a new build directory with an existing parent.\n' >&2
  exit 1
fi

if [ "$(git -C "$source_dir" rev-parse HEAD)" != "$revision" ] ||
  ! git -C "$source_dir" diff --unified=0 --src-prefix=a/ --dst-prefix=b/ --binary HEAD | cmp -s - "$script_dir/single-thread.patch" ||
  [ -n "$(git -C "$source_dir" ls-files --others)" ]; then
  printf 'OpenRCT2 source must contain exactly the pinned revision and single-thread patch.\n' >&2
  exit 1
fi
if ! emcc --version | head -n 1 | grep -q 'Emscripten.* 5\.0\.0 '; then
  printf 'OpenRCT2 proof requires Emscripten 5.0.0.\n' >&2
  exit 1
fi
cache=${EM_CACHE:-/emsdk/upstream/emscripten/cache}
for port in zlib sdl2 libpng bzip2; do
  if [ ! -s "$cache/ports/$port/.emscripten_url" ]; then
    printf 'Prepare the %s port from its pinned source before building offline.\n' "$port" >&2
    exit 1
  fi
done

emcmake cmake -S "$source_dir" -B "$build_dir" -G Ninja \
  -DDISABLE_NETWORK=ON -DDISABLE_HTTP=ON -DDISABLE_OPENGL=ON -DDISABLE_TTF=ON \
  -DDISABLE_FLAC=ON -DDISABLE_VORBIS=ON -DDISABLE_VERSION_CHECKER=ON -DDISABLE_DISCORD_RPC=ON \
  -DENABLE_SCRIPTING=OFF -DDISABLE_IPO=ON -DOPENRCT2_USE_CCACHE=OFF -DCMAKE_BUILD_TYPE=Release \
  -DDOWNLOAD_TITLE_SEQUENCES=OFF -DDOWNLOAD_OBJECTS=OFF -DDOWNLOAD_OPENSFX=OFF -DDOWNLOAD_OPENMUSIC=OFF \
  -DICU_INCLUDE_DIR=/ext/icu/icu4c/source/common \
  -DICU_DATA_LIBRARIES=/ext/icu/icu4c/source/lib/libicuuc.so \
  -DICU_DT_LIBRARY_RELEASE=/ext/icu/icu4c/source/stubdata/libicudata.so \
  -DLIBZIP_LIBRARIES=/ext/libzip/build/lib/libzip.a \
  -DZSTD_LIBRARIES=/ext/zstd/build/build/lib/libzstd.a \
  '-DEMSCRIPTEN_FLAGS=-sUSE_SDL=2 -sUSE_ZLIB=1 -sUSE_BZIP2=1 -sUSE_LIBPNG=1 -O2' \
  '-DEMSCRIPTEN_EXPORTED_FUNCTIONS=_GetVersion,_main' \
  '-DEMSCRIPTEN_LDFLAGS=-Wl,--fatal-warnings -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=2GB -sINITIAL_MEMORY=512MB -sSTACK_SIZE=8388608 -sMIN_WEBGL_VERSION=2 -sMAX_WEBGL_VERSION=2 -sEXPORTED_RUNTIME_METHODS=ccall,FS,callMain,UTF8ToString,stringToNewUTF8 -lworkerfs.js -sMODULARIZE=1 -sEXPORT_NAME=OPENRCT2_WEB -sENVIRONMENT=worker -sDYNAMIC_EXECUTION=0'
cmake --build "$build_dir" --target openrct2 --parallel 2
