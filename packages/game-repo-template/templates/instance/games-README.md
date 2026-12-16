# Games

Each game lives in `games/<game-slug>/`. Add one from the repository root with `gm new <game-2d|game-3d> <game-slug>`.

Game repositories reference host library packs in `assets.lock.json`; do not copy pack files here. Small game-owned assets may live in the game repository when their rights permit it; `games/<game>/assets/` and `games/<game>/art/` are trackable. See [the asset policy](https://github.com/its-everdred/open-game-maker/blob/main/docs/reference/game-assets-in-repo.md) for the current tooling limits.
