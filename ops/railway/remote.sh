# Commands and files for the running api container on Railway (#3308). Sourced, never run; the caller sets $env_dir.
# Railway's SSH relay knows the service by its public address, and this host by a key that somebody registered in the
# dashboard (Account > SSH Keys). `railway ssh` would first look that key up, which a project token may not do.
railway_ssh_key=${OGM_RAILWAY_SSH_KEY:-$HOME/.config/ogm/railway_ssh}
railway_ssh_options=(-i "$railway_ssh_key" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=20
  -o StrictHostKeyChecking=accept-new)

# api_relay: <the api service's address>@ssh.railway.com, from OGM_RAILWAY_API_ORIGIN in railway.env.
api_relay() {
  local origin
  origin=$(sed -n 's/^OGM_RAILWAY_API_ORIGIN=//p' "$env_dir/railway.env" 2> /dev/null | tail -n 1 | tr -d "\"'")
  [[ $origin =~ ^https://([A-Za-z0-9.-]+)/?$ ]] ||
    { printf 'set OGM_RAILWAY_API_ORIGIN in %s/railway.env\n' "$env_dir" >&2; return 1; }
  printf '%s@ssh.railway.com\n' "${BASH_REMATCH[1]}"
}

# api_run <command>: one shell line in the container, as root. Its stdin is this function's.
api_run() {
  local relay
  relay=$(api_relay) || return 1
  ssh -T "${railway_ssh_options[@]}" "$relay" "$1"
}

# api_put <file> <path in the container>
api_put() {
  local relay
  relay=$(api_relay) || return 1
  scp -q "${railway_ssh_options[@]}" "$1" "$relay:$2"
}
