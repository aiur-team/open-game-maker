#!/bin/sh
# cpufreq may not see the PLL programmed by Miyoo firmware's cpuclock.
set -eu

[ "${OGM_BRINGUP_EMULATED:-0}" != 1 ] || exit 1
tool=${OGM_BRINGUP_CLOCK_TOOL:-}
case $tool in
    /*) [ -x "$tool" ] || exit 1 ;;
    *) exit 1 ;;
esac
status=0
value=$("$tool" 2>/dev/null) || status=$?
# spruce v4.7.0 prints the PLL reading after its usage line and exits 1.
printf '%s\n' "$value" | awk -v status="$status" '
    NR == 1 && /^usage: cpuclock freq\[MHz, 100 - 2400\]$/ { usage = 1; next }
    NR == usage + 1 && /^(now )?cpuclock=[0-9]+ \(lpf=[0-9]+, post_div=[0-9]+\)$/ {
        sub(/^(now )?cpuclock=/, "")
        khz = int(($1 + 500) / 1000)
    }
    NR == 1 && /^[0-9]+$/ { khz = $1 * 1000 }
    END {
        if (NR != usage + 1 || (status != 0 && !(status == 1 && usage)) || khz < 100000 || khz > 2400000) exit 1
        printf "%.0f\n", khz
    }
'
