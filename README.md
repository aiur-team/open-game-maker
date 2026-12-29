# Open Game Maker

Make games for the web with your coding agent. Games run on phones, tablets and computers.

## Make a game with your own agent

You need Node 24 or newer and git (macOS, Linux, or Windows with WSL). Tell Claude Code, Codex or another agent:

> Read https://raw.githubusercontent.com/aiur-team/open-game-maker/main/apps/web/public/agent.md and make a game with me.

Or start yourself:

```sh
npm install -g https://github.com/aiur-team/open-game-maker/releases/latest/download/gm.tgz
gm start my-game
```

`gm start` makes the game, installs the skills for your agent and prints the next steps. New games use three.js (3D) or
Phaser (2D). An app that runs this repository serves the same page for agents at `/agent.md`.

`gm login --app <address>` signs a computer in to an app that lets agents sign in, once for every agent on it. The asset
catalogue and publishing are not open to outside developers yet
([#4690](https://github.com/aiur-team/open-game-maker/issues/4690)).

## Run a studio

[SETUP.md](SETUP.md) sets up a host. [AGENTS.md](AGENTS.md) is for work on this repository.
