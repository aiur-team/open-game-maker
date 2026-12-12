#!/bin/sh
# Build curl with static libcurl and mbedTLS, targeting the firmware's glibc.
set -eu
umask 022

root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
out=${1:-"$root/out"}
jobs=${OGM_CURL_BUILD_JOBS:-2}
case $jobs in ''|0|*[!0-9]*) printf 'build-curl: invalid job count\n' >&2; exit 2 ;; esac
if [ "$#" -gt 1 ]; then printf 'Usage: %s [output directory]\n' "$0" >&2; exit 2; fi

toolchain=$("$root/scripts/fetch-toolchain.sh")
# fetch-toolchain emits two shell-quoted exports.
eval "$toolchain"
tool="$OGM_TOOLCHAIN_DIR/bin/arm-linux-gnueabihf"
export CC="$tool-gcc" AR="$tool-ar" RANLIB="$tool-ranlib" STRIP="$tool-strip"
export CFLAGS="-Os -marm -mtune=cortex-a7 -mfpu=neon-vfpv4 -mfloat-abi=hard"
# Do not discover libraries on the build host.
export PKG_CONFIG_LIBDIR='' PKG_CONFIG_PATH=''

curl_version=8.24.0
curl_sha=fc2186817a3966cc99567da5d7284bcd5ed0538d654a634f666ebeeeebe4b174
mbedtls_version=3.6.8
mbedtls_sha=bc54b818e87f49c0b3281dd85d24adaede0e63b4e822e3fbd49c005a38b9595b
mkdir -p "$out/bin"
out=$(CDPATH='' cd -- "$out" && pwd)
scratch=$(mktemp -d "$out/.build-curl.XXXXXX")
trap 'rm -rf -- "$scratch"' 0
trap 'exit 1' HUP INT TERM

download() {
    curl -q --fail --location --silent --show-error --proto '=https' --proto-redir '=https' \
        --retry 2 --output "$scratch/$1" "$2"
    printf '%s  %s\n' "$3" "$scratch/$1" | sha256sum --check -
    tar -xf "$scratch/$1" -C "$scratch"
}
download "curl-$curl_version.tar.xz" "https://curl.se/download/curl-$curl_version.tar.xz" "$curl_sha"
download "mbedtls-$mbedtls_version.tar.bz2" \
    "https://github.com/Mbed-TLS/mbedtls/releases/download/mbedtls-$mbedtls_version/mbedtls-$mbedtls_version.tar.bz2" \
    "$mbedtls_sha"

mbedtls="$scratch/mbedtls-$mbedtls_version"
make -C "$mbedtls/library" -j "$jobs" static
mkdir "$mbedtls/lib"
cp "$mbedtls"/library/libmbed*.a "$mbedtls/lib/"

(
    cd "$scratch/curl-$curl_version"
    ./configure --host=arm-linux-gnueabihf --with-mbedtls="$mbedtls" \
        --disable-shared --enable-static --disable-docs --disable-manual \
        --disable-ftp --disable-file --disable-ipfs --disable-ldap --disable-ldaps --disable-rtsp \
        --disable-proxy --disable-dict --disable-telnet --disable-tftp --disable-pop3 --disable-imap \
        --disable-smtp --disable-gopher --disable-mqtt --disable-websockets \
        --without-ca-bundle --without-ca-path --without-zlib --without-brotli --without-zstd \
        --without-libpsl --without-libidn2 --without-nghttp2
    make -j "$jobs" -C lib
    make -j "$jobs" -C src
)
"$STRIP" "$scratch/curl-$curl_version/src/curl"
"$root/scripts/check-needed.sh" "$scratch/curl-$curl_version/src/curl"
mv -f "$scratch/curl-$curl_version/src/curl" "$out/bin/curl"
printf 'Built Miyoo curl at %s\n' "$out/bin/curl"
