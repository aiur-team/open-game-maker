#!/bin/bash
# mac.sh desktop | newest | oldest: Safari on the Mac, or in the simulator with the newest or oldest installed iOS.
set -uo pipefail
target=$1; log=results/versions-$target.txt
url='http://127.0.0.1:3663/?unit=set&hold=6000'
runs=('ticket-1 ' 'ticket-2 ' 'ticket-3 ' 'host-1 &layer=host' 'host-2 &layer=host' 'host-3 &layer=host' 'selftest &break=1')
wait_for() { for _ in $(seq "$2"); do [ -f "$1" ] && return 0; sleep 1; done; echo "::warning::no $1"; return 1; }
{ sw_vers; defaults read /Applications/Safari.app/Contents/Info CFBundleShortVersionString | sed 's/^/Safari /'
  sysctl -n machdep.cpu.brand_string; xcodebuild -version; xcrun simctl list runtimes; } | tee "$log"
if [ "$target" = desktop ]; then
  for run in "${runs[@]}"; do
    id="mac-${run%% *}"
    open -F -a Safari "$url&id=$id${run#* }"
    wait_for "results/$id.mid.json" 60 && screencapture -x "results/$id.mid.png"
    wait_for "results/$id.done.json" 40 && sleep 1 && screencapture -x "results/$id.png"
    pkill -x Safari; sleep 2
  done
  ls results; exit 0
fi
xcrun simctl list runtimes -j | python3 -c '
import json, sys
r = [x for x in json.load(sys.stdin)["runtimes"] if x["isAvailable"] and ".iOS-" in x["identifier"]]
r.sort(key=lambda x: [int(n) for n in x["version"].split(".")])
if sys.argv[1] == "oldest" and len(r) < 2: sys.exit("only one iOS installed")
x = r[-1] if sys.argv[1] == "newest" else r[0]
phones = [d for d in x["supportedDeviceTypes"] if d.get("productFamily") == "iPhone"]
print(x["identifier"], x["version"], phones[-1]["identifier"])
' "$target" > runtimes.txt || exit 1
read -r runtime version device < runtimes.txt
echo "Used: iOS $version, $device" | tee -a "$log"
udid=$(xcrun simctl create test "$device" "$runtime")
xcrun simctl bootstatus "$udid" -b
for run in "${runs[@]}"; do
  id="ios-$version-${run%% *}"
  xcrun simctl terminate "$udid" com.apple.mobilesafari 2>/dev/null; sleep 1
  for _ in 1 2 3; do xcrun simctl openurl "$udid" "$url&id=$id${run#* }" && break; sleep 10; done
  wait_for "results/$id.mid.json" 90 && xcrun simctl io "$udid" screenshot "results/$id.mid.png"
  wait_for "results/$id.done.json" 40; sleep 1
  xcrun simctl io "$udid" screenshot "results/$id.png"
done
ls results
