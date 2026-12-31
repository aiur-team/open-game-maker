#!/bin/sh
# Stands in for Chromium, as the server takes no arguments from the other computer: started as
# packages/gm-verify/src/browser.ts does on a graphics card, and always in Chromium's own sandbox.
for arg; do
  shift
  case $arg in
    --no-sandbox | --use-angle=* | --use-gl=* | --enable-unsafe-swiftshader) ;;
    *) set -- "$@" "$arg" ;;
  esac
done
exec "$0.real" "$@" --use-angle=gl-egl --enable-gpu --ignore-gpu-blocklist --disable-gpu-compositing --mute-audio
