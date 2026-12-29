# Changes from CloudAI-X/threejs-skills@0e181866f095b5f06d005133876e926515390d95

Each upstream skill is one page of `gm-three`: `<skill>/SKILL.md` is `references/<topic>.md`, its own reference page
sits beside it. Every file gains `license`, `source` and `modified` front-matter keys; `source` names the upstream
path. `threejs-react-three-fiber` and `threejs-asset-pipeline` (needs the gltf-transform CLI, operator-side, see
OGM-063) are not vendored. Files with `modified: true`:

- references/fundamentals.md: the two jsDelivr import maps replaced with Vite imports (`npm i three`, bundled, offline).
- references/loaders.md: the `setURLModifier` example rewrites to a relative `static/` path instead of a remote host.
