#!/bin/bash
# fleet-tick.sh: entry point for ogm-fleet-tick.service (timer every 10 min). Logic and docs: fleet-tick.py. DRY=1 = log only.
exec /usr/bin/python3 "$HOME/.local/state/ogm/scratch/fleet-tick.py" "$@"
