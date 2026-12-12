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
- An integration repository and exact commit, a repository-relative recipe path, and any repository-relative patch
  paths. That versioned recipe is where the build configuration and verification checks belong. It must support a
  separate editable fork per instance and must not overwrite instance-local changes without an explicit conflict.
- The core package, import entry, exact released version and full core commit for each packaged shim. The release
  version must contain the same core-commit prefix used by core releases. The existing mGBA adapter is
  `@gm/sdk/shim-mgba`; its staging entry is `@gm/sdk/shim-mgba/stage`. See [its contract](shim-mgba.md).
  Every shim in a release must share one core pin, and entries from the same package must also share one version.
  The package and entry use their source names;
  resolve the install specifier and registry from the destination instance's matching `vendor/core-packages.json`,
  which may map `@gm/sdk` to a published package with an `npm:` alias.
- Tested devices and controls, editor and save behavior, known limitations, a verification date and an evidence link.

Media and evidence links must not contain credentials or private data. Treat the recipe and patch paths as references
to reviewed source, not as commands to execute from catalog data. An installer must review and reconcile upstream and
shim updates with the destination fork; this catalog does not implement that installer. The import recipe (#1379),
first verified integration (#1383 / #1855), discovery UI and second-instance proof remain outstanding.
