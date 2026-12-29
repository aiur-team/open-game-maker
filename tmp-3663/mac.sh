#!/bin/bash
# Safari in the iOS simulator (newest and oldest installed iOS) and desktop Safari, three fresh starts each.
set -uo pipefail
url=http://127.0.0.1:3663/
wait_for() { for _ in $(seq "$2"); do [ -f "$1" ] && return 0; sleep 1; done; echo "::warning::no $1"; return 1; }
sw_vers | tee results/mac-versions.txt
defaults read /Applications/Safari.app/Contents/Info CFBundleShortVersionString | sed 's/^/Safari /' | tee -a results/mac-versions.txt
xcodebuild -version | tee -a results/mac-versions.txt
xcrun simctl list runtimes | tee -a results/mac-versions.txt

desktop() { # id query
  open -F -a Safari "$url?id=$1$2"
  wait_for "results/$1.mid.json" 60 && screencapture -x "results/$1.mid.png"
  wait_for "results/$1.done.json" 30 && sleep 1 && screencapture -x "results/$1.png"
  pkill -x Safari; sleep 3
}
for n in 1 2 3; do desktop "mac-safari-$n" ''; done
desktop mac-safari-selftest '&break=1'

xcrun simctl list runtimes -j | python3 -c '
import json, sys
r = [x for x in json.load(sys.stdin)["runtimes"] if x["isAvailable"] and x["identifier"].split(".")[-1].startswith("iOS")]
r.sort(key=lambda x: [int(n) for n in x["version"].split(".")])
for x in ([r[-1], r[0]] if len(r) > 1 else r):
    phones = [d for d in x["supportedDeviceTypes"] if d.get("productFamily") == "iPhone"]
    print(x["identifier"], x["version"], phones[-1]["identifier"])
' > runtimes.txt
cat runtimes.txt
while read -r runtime version device <&3; do
  udid=$(xcrun simctl create "t$version" "$device" "$runtime") || continue
  echo "iOS $version on $device" | tee -a results/mac-versions.txt
  xcrun simctl boot "$udid"; xcrun simctl bootstatus "$udid" -b
  for n in 1 2 3 selftest; do
    id="ios-$version-$n"; query=''; [ "$n" = selftest ] && query='&break=1'
    xcrun simctl terminate "$udid" com.apple.mobilesafari 2>/dev/null; sleep 2
    xcrun simctl openurl "$udid" "$url?id=$id$query" || { sleep 20; xcrun simctl openurl "$udid" "$url?id=$id$query"; }
    wait_for "results/$id.mid.json" 90 && xcrun simctl io "$udid" screenshot "results/$id.mid.png"
    wait_for "results/$id.done.json" 30; sleep 1
    xcrun simctl io "$udid" screenshot "results/$id.png"
  done
  xcrun simctl shutdown "$udid"
done 3< runtimes.txt
ls -l results
