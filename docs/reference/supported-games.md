# Supported external games catalog

The supported-games catalog is shared core data, separate from an instance's installed Games list and from research
candidates. Authenticated users can read `GET /api/v1/supported-games` and `GET /api/v1/supported-games/:id`. The list
returns `{ schemaVersion: 1, games: [...] }`; the detail route returns `{ game }` or 404. Both are read-only. An entry
does not register a game, create a fork, or grant access to an installed game.

The catalog currently has no entries: no external game has yet completed the required integration and verification.
Do not add a research candidate or a test fixture as a supported game. The catalog is curated in
`services/api/src/supported-games/catalog.ts`; its contract is `SupportedGamesCatalog` in `@ogm/contracts`. Invalid
data fails route initialization. Validation checks the metadata's shape and pins; it does not prove the cited evidence
or licences are valid. Review those independently before adding an entry.

Each game has an id, title, description and attributed, real screenshots or clips. Each supported release records:

- An exact upstream repository and 40-character commit, upstream version, and licence names and scopes for that pin.
  For recipes using `gm games import`, record the repository as `https://github.com/<owner>/<repo>`.
- An integration repository and exact commit, the recipe's repository-relative path and SHA-256 of its raw Git blob,
  and any repository-relative patch paths. That versioned recipe is where the build configuration and verification
  checks belong. It must support a separate editable fork per instance and must report conflicts before overwriting
  instance-local changes.
- The core package, import entry, exact released version and full core commit for each packaged shim. The release
  version must contain the same core-commit prefix used by core releases. The existing mGBA adapter is
  `@gm/sdk/shim-mgba`; its staging entry is `@gm/sdk/shim-mgba/stage`. See [its contract](shim-mgba.md).
  Every shim in a release must share one core pin, and entries from the same package must also share one version.
  The package and entry use their source names;
  resolve the install specifier and registry from the destination instance's matching `vendor/core-packages.json`,
  which may map `@gm/sdk` to a published package with an `npm:` alias.
- Tested devices and controls, editor and save behavior, known limitations, a verification date and an evidence link.

Media and evidence links must be safe to share without credentials or private data. Review the recipe, its patch
references and the resolved shim versions together before curating a release. To extract and hash the committed
recipe from a checkout of the integration repository, choose a new output path and run:

```sh
(
  set -C
  git --no-replace-objects cat-file blob '<recipe-commit>:<recipe-path>' > '<recipe.json>'
) && sha256sum '<recipe.json>'
```

## Find and import a release

While signed in to a trusted OGM instance, save the JSON response from `/api/v1/supported-games` to a local file.
Use that export to list game IDs or inspect one entry and its releases:

```sh
gm games supported --catalog <catalog.json>
gm games supported <game-id> --catalog <catalog.json>
```

The text listing shows ten titles by default. Use `--limit <n>` to change that count. The JSON listing contains the
complete catalog.

Select a supported release and review its recipe from the listed integration commit. The catalog-aware fork command
checks the selected release's recipe digest and upstream repository and commit before contacting GitHub. See
[import and build steps](external-game-import.md#fork-build-and-inspect). Keep the catalog export with your import
evidence so the exact release, patches and shim pins can be inspected later. Use the
[second-host proof](../ops/external-game-second-host-proof.md) for independent installation and update verification.
