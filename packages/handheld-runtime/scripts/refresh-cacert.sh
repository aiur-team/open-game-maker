#!/bin/sh
set -eu
umask 022

pkg=$(CDPATH='' cd -- "$(dirname -- "$0")/../pkg/miyoo" && pwd)
scratch=$(mktemp -d "$pkg/.refresh-cacert.XXXXXX")
trap 'rm -rf -- "$scratch"' 0
trap 'exit 1' HUP INT TERM
url=https://curl.se/ca/cacert.pem
for file in cacert.pem cacert.pem.sha256; do
    curl -q --fail --location --silent --show-error --proto '=https' --proto-redir '=https' \
        --output "$scratch/$file" "${url%/*}/$file"
done
(cd "$scratch" && sha256sum --check cacert.pem.sha256)
grep -q '^## Certificate data from Mozilla as of: ' "$scratch/cacert.pem"
mv -f "$scratch/cacert.pem" "$pkg/cacert.pem"
