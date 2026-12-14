#!/usr/bin/env bash
# ogm-stack-check decides whether auto-update rolls the services back (core #1659): a wrong green leaves a broken
# release serving, a wrong red rolls back a good one.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/stack-check.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
mkdir "$scratch/bin" "$scratch/codes"
# Fake curl: the status for a port comes from codes/<port>; a missing file is a closed port (curl prints 000).
cat > "$scratch/bin/curl" <<'SCRIPT'
#!/usr/bin/env bash
url=${!#}; port=${url#http://127.0.0.1:}; port=${port%%/*}
echo "$port" >> "$CODES/calls"
if [[ -f "$CODES/$port" ]]; then head -n1 "$CODES/$port"; sed -i 1d "$CODES/$port"; [[ -s "$CODES/$port" ]] || rm "$CODES/$port"; else printf 000; fi
SCRIPT
chmod +x "$scratch/bin/curl"
export PATH="$scratch/bin:$PATH" CODES="$scratch/codes" OGM_STACK_CHECK_SERVICES='api=4300 rooms=4302' OGM_STACK_CHECK_POLL_SEC=0
run() { "$root/ops/bin/ogm-stack-check"; }
# All services answer 200: green.
printf '200\n' > "$CODES/4300"; printf '200\n' > "$CODES/4302"
out=$(run); [[ $out == *'all services healthy'* ]]
# A service that is still starting (closed port, then 502, then 200) is waited for, not rolled back.
printf '000\n502\n200\n' > "$CODES/4300"; printf '200\n' > "$CODES/4302"
out=$(run); [[ $out == *'all services healthy'* ]]
# A service that never answers 200 within the wait is red and named; the healthy one is not.
printf '200\n' > "$CODES/4300"
export OGM_STACK_CHECK_WAIT_SEC=1 OGM_STACK_CHECK_POLL_SEC=0.2
if out=$(run); then echo 'expected red' >&2; exit 1; fi
[[ $out == *'from rooms within'* && $out != *api* ]]
# A 500 from /healthz is red too: port bound is not enough.
for i in 1 2 3 4 5 6 7 8 9 10; do echo 500; done > "$CODES/4300"; printf '200\n' > "$CODES/4302"
if out=$(run); then echo 'expected red' >&2; exit 1; fi
[[ $out == *'from api within'* ]]
echo 'stack-check: ok'
