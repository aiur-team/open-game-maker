#!/usr/bin/env bash
# ogm-dns-diff against a stub dig: a matching server passes, a drifted one names each rrset, a dead one errors.
set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
mkdir "$scratch/bin"

# Answers live in $scratch/<server>/<name> <type>; a missing server directory times out like dig does.
# The SOA header probe (+comments) reads <server>/header, else an authoritative NOERROR.
cat > "$scratch/bin/dig" << 'SH'
#!/usr/bin/env bash
server=${@: -3:1}; name=${@: -2:1}; type=${@: -1}
dir=$STUB_DNS/${server#@}
[[ -d $dir ]] || { echo ';; connection timed out; no servers could be reached'; exit 9; }
if [[ " $* " == *' +comments '* ]]; then
  cat "$dir/header" 2> /dev/null ||
    printf ';; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 1\n;; flags: qr aa; QUERY: 1, ANSWER: 1\n'
  exit 0
fi
cat "$dir/$name $type" 2> /dev/null || true
SH
chmod +x "$scratch/bin/dig"
export PATH=$scratch/bin:$PATH STUB_DNS=$scratch

cat > "$scratch/zone" << 'ZONE'
$ORIGIN example.test.
$TTL 300
@        IN A     192.0.2.1   ; apex
         IN MX    10 mx1
         IN MX    20 MX2.Example.Test.
www  60  IN CNAME site.example.net.
_dmarc   IN TXT   "v=DMARC1; p=none;"
key      TXT      "abc" "def\"g"
ZONE

answers() {
  local dir=$scratch/$1
  mkdir -p "$dir"
  printf '192.0.2.1\n' > "$dir/example.test. A"
  printf '10 mx1.example.test.\n20 mx2.example.test.\n' > "$dir/example.test. MX"
  printf 'site.example.net.\n' > "$dir/www.example.test. CNAME"
  printf '"v=DMARC1; p=none;"\n' > "$dir/_dmarc.example.test. TXT"
  printf '"abcdef\\"g"\n' > "$dir/key.example.test. TXT"
}

answers same
"$repo/ops/bin/ogm-dns-diff" --server same "$scratch/zone" > "$scratch/out"
assert_eq '0 of 5 rrsets differ at same' "$(cat "$scratch/out")" 'a server with the same records must report zero differences'

answers drift
printf '10 mx1.example.test.\n5 route1.mx.example.net.\n' > "$scratch/drift/example.test. MX"
rm "$scratch/drift/www.example.test. CNAME"
status=0
"$repo/ops/bin/ogm-dns-diff" --server drift "$scratch/zone" > "$scratch/out" || status=$?
assert_eq 1 "$status" 'differences must exit 1 so a cutover script stops'
assert_eq 'DIFF example.test. MX
  - 20 mx2.example.test.
  + 5 route1.mx.example.net.
DIFF www.example.test. CNAME
  - site.example.net.
2 of 5 rrsets differ at drift' "$(cat "$scratch/out")" 'each drifted rrset lists its missing and extra values'

status=0
"$repo/ops/bin/ogm-dns-diff" --server dead "$scratch/zone" > /dev/null 2> "$scratch/err" || status=$?
assert_eq 2 "$status" 'an unreachable server is an error, never a clean or a diff report'
assert_grep 'connection timed out' "$scratch/err"

printf 'www IN A 192.0.2.9\n' > "$scratch/no-origin"
status=0
"$repo/ops/bin/ogm-dns-diff" --server same "$scratch/no-origin" > /dev/null 2> "$scratch/err" || status=$?
assert_eq 2 "$status" 'a relative name without $ORIGIN must be refused'

answers refused
printf ';; ->>HEADER<<- opcode: QUERY, status: REFUSED, id: 1\n;; flags: qr; QUERY: 1, ANSWER: 0\n' > "$scratch/refused/header"
status=0
"$repo/ops/bin/ogm-dns-diff" --server refused "$scratch/zone" > "$scratch/out" 2> "$scratch/err" || status=$?
assert_eq 2 "$status" 'a server that does not serve the zone (pending zone, wrong host) is an error, not a full diff'
assert_grep 'not authoritative for example.test.' "$scratch/err"
assert_not_grep 'DIFF' "$scratch/out"

printf '$ORIGIN example.test.\n; nothing but comments\n' > "$scratch/empty"
status=0
"$repo/ops/bin/ogm-dns-diff" --server same "$scratch/empty" > "$scratch/out" 2> "$scratch/err" || status=$?
assert_eq 2 "$status" 'an empty or truncated zone must never pass as zero differences'
assert_grep 'no records to compare' "$scratch/err"

echo 'PASS dns-diff'
