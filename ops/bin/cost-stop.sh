# The emergency stops of Settings > Budget, for this host's own scripts (#3721). Sourced, never run. The API writes the
# file (services/api/src/costs/stops.ts); a host that moves it sets OGM_COST_STOPS_FILE for these scripts too.
# shellcheck shell=bash

# cost_stopped <provider>: an admin paused it. No file: nothing was ever paused. A file that cannot be read counts as
# paused: no money is spent on a guess.
cost_stopped() {
  local file=${OGM_COST_STOPS_FILE:-$HOME/.local/share/ogm/cost-stops.json}
  [[ -e $file ]] || return 1
  ! jq -e --arg provider "$1" '.stopped | type == "array" and index($provider) == null' "$file" > /dev/null 2>&1
}
