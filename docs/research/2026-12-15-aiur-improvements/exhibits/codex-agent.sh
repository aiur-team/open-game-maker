#!/bin/bash
# codex-agent.sh <name> <prompt-file>: a durable background agent on Codex (headless `codex exec`, gamebuilder account) as a
# systemd user unit, so main-session interrupts can't kill it. Codex-first (Kevin 12-15); research-ticket.sh is the Claude twin.
# Log: ~/.local/state/ogm/research-agents/<name>.log; ends "exit=<n> codex-agent <name>".
set -u
name=$1 prompt=$(realpath -e -- "$2") || exit 2
L=~/.local/state/ogm/research-agents; mkdir -p "$L"
systemd-run --user --unit="ogm-codex-$name" --collect -p WorkingDirectory=$HOME/games/open-game-maker-2000 \
  -p CPUWeight=30 -E PATH="$PATH" -E HOME="$HOME" -E CODEX_HOME="$HOME/.aiur/accounts/codex/gamebuilder" \
  /bin/bash -c "codex exec --sandbox workspace-write -c sandbox_workspace_write.network_access=true --skip-git-repo-check -C '$HOME/games/open-game-maker-2000' - < '$prompt' > '$L/$name.log' 2>&1; echo \"exit=\$? codex-agent $name\" >> '$L/$name.log'"
