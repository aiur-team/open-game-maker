#!/bin/bash
# research-ticket.sh <name> <prompt-file>: a durable background agent (headless Claude, kevinweaver2 login since 12-15) that researches
# one Kevin ask and files/updates its ticket. Runs as a systemd user unit, so main-session interrupts can't kill it (Kevin 12-14).
# Log: ~/.local/state/ogm/research-agents/<name>.log; ends "exit=<n> research-ticket <name>".
set -u
name=$1 prompt=$(realpath -e -- "$2") || exit 2
L=~/.local/state/ogm/research-agents; mkdir -p "$L"
claude_bin=/home/orangekid/.aiur/repo/its-everdred/open-game-maker-2000/executor/claude-headless/stable/claude  # pinned hard link: npm self-updates remove the nvm symlink for seconds (card-audit exit 127, 12-14)
systemd-run --user --unit="ogm-research-$name" --collect -p WorkingDirectory=$HOME/games/open-game-maker-2000 \
  -E PATH="$PATH" -E HOME="$HOME" -E CLAUDE_CONFIG_DIR="$HOME/.claude" \
  /bin/bash -c "'$claude_bin' -p \"\$(cat '$prompt')\" --setting-sources project --strict-mcp-config --no-session-persistence --permission-mode bypassPermissions > '$L/$name.log' 2>&1; echo \"exit=\$? research-ticket $name\" >> '$L/$name.log'"
