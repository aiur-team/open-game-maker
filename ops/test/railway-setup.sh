#!/usr/bin/env bash
# ogm-railway-setup against a fake railway binary (#3308): what a first run creates, that a second run creates nothing,
# and what a refusal does.

set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
root=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
setup=$root/ops/bin/ogm-railway-setup
export OGM_RAILWAY_TOKEN_FILE=$scratch/railway.token OGM_RAILWAY_BIN=$scratch/railway
calls=$scratch/calls state=$scratch/state
mkdir "$state"

# The fake keeps services, volumes and domains as files, and answers `railway api <document> --variables <json>`.
cat > "$OGM_RAILWAY_BIN" << FAKE
#!/usr/bin/env bash
[[ \$RAILWAY_TOKEN == project-token-abc && \$1 == api ]] || exit 9
cd '$state'
field=\$(grep -oE 'projectToken|serviceCreate\(|serviceInstanceUpdate|volumeCreate|serviceDomainCreate|domains\(|project\(' <<< "\$2" | head -n 1)
[[ \$field != *Create* && \$field != serviceInstanceUpdate ]] || printf '%s %s\n' "\${field%(}" "\$4" >> '$calls'
[[ ! -e '$scratch/refuse-'\${field%(} ]] || { echo '{"data":null,"errors":[{"message":"Not Authorized"}]}'; exit 0; }
input() { jq -r ".i.\$1" <<< "\$vars"; }
vars=\$4
case \$field in
  projectToken) echo '{"data":{"projectToken":{"projectId":"p1","environmentId":"e1"}}}' ;;
  'project(')
    services=\$(for f in service-*; do [[ -e \$f ]] && printf '{"node":{"id":"%s","name":"%s"}}\n' "id-\${f#service-}" "\${f#service-}"; done | jq -sc .)
    volumes=\$(for f in volume-*; do [[ -e \$f ]] && printf '{"node":{"serviceId":"%s","mountPath":"/data"}}\n' "\${f#volume-}"; done | jq -sc .)
    printf '{"data":{"project":{"services":{"edges":%s}},"environment":{"volumeInstances":{"edges":%s}}}}\n' "\$services" "\$volumes" ;;
  'serviceCreate(') touch "service-\$(input name)"; printf '{"data":{"serviceCreate":{"id":"id-%s"}}}\n' "\$(input name)" ;;
  serviceInstanceUpdate) echo '{"data":{"serviceInstanceUpdate":true}}' ;;
  volumeCreate) touch "volume-\$(input serviceId)"; echo '{"data":{"volumeCreate":{"id":"v1"}}}' ;;
  'domains(') service=\$(jq -r .s <<< "\$vars")
    [[ -e domain-\$service ]] && list="{\"domain\":\"\$service.up.example\"}" || list=
    printf '{"data":{"domains":{"serviceDomains":[%s]}}}\n' "\$list" ;;
  serviceDomainCreate) touch "domain-\$(input serviceId)"
    printf '{"data":{"serviceDomainCreate":{"domain":"%s.up.example"}}}\n' "\$(input serviceId)" ;;
esac
FAKE
chmod +x "$OGM_RAILWAY_BIN"
run() {
  set +e
  "$setup" > "$scratch/out" 2>&1
  code=$?
  set -e
}

run
assert_eq 65 "$code" 'no token exits 65'
printf 'project-token-abc\n' > "$OGM_RAILWAY_TOKEN_FILE"

# A refused setting is named and does not stop the rest; the exit code says so.
touch "$scratch/refuse-serviceInstanceUpdate"
run
assert_eq 1 "$code" 'a refused setting exits 1'
assert_grep 'Railway says: Not Authorized' "$scratch/out"
assert_grep 'settings of api: refused; set region US West and healthcheck path /healthz' "$scratch/out"
assert_grep 'volume of api: created at /data' "$scratch/out"
rm -- "$scratch/refuse-serviceInstanceUpdate" "$state"/* "$calls"

# First run: both services, their settings before the volume, the volume on api only, one public address each on 8080.
run
assert_eq 0 "$code" "a first run exits 0: $(cat "$scratch/out")"
assert_eq 'serviceCreate {"i":{"projectId":"p1","environmentId":"e1","name":"api"}}
serviceInstanceUpdate {"s":"id-api","e":"e1","i":{"region":"us-west2","healthcheckPath":"/healthz"}}
serviceCreate {"i":{"projectId":"p1","environmentId":"e1","name":"rooms"}}
serviceInstanceUpdate {"s":"id-rooms","e":"e1","i":{"region":"us-west2","healthcheckPath":"/healthz"}}
volumeCreate {"i":{"projectId":"p1","environmentId":"e1","serviceId":"id-api","mountPath":"/data"}}
serviceDomainCreate {"i":{"serviceId":"id-api","environmentId":"e1","targetPort":8080}}
serviceDomainCreate {"i":{"serviceId":"id-rooms","environmentId":"e1","targetPort":8080}}' "$(cat "$calls")"
assert_eq 'OGM_RAILWAY_API_ORIGIN=https://id-api.up.example
OGM_RAILWAY_ROOMS_ORIGIN=https://id-rooms.up.example' "$(tail -n 2 "$scratch/out")" 'prints the lines for railway.env'

# Second run: nothing is created, the same addresses come out.
rm "$calls"
run
assert_eq 0 "$code" 'a second run exits 0'
assert_not_grep 'Create' "$calls"
assert_grep 'service api: there already' "$scratch/out"
assert_grep 'volume of api: there already' "$scratch/out"
assert_grep 'OGM_RAILWAY_ROOMS_ORIGIN=https://id-rooms.up.example' "$scratch/out"

# A refused service stops at once: nothing else would have a place.
rm -- "$state"/* "$calls"
touch "$scratch/refuse-serviceCreate"
run
assert_eq 1 "$code" 'a refused service exits 1'
assert_eq 1 "$(wc -l < "$calls")" 'and nothing follows it'
echo 'railway-setup: ok'
