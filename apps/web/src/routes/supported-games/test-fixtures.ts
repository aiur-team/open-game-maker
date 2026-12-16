import type { SupportedGame } from '@ogm/contracts/browser';

const revision = 'a'.repeat(40);
const release = {
  version: '1.0.0',
  upstream: { repository: 'https://example.test/original', revision, version: 'Original 1.0' },
  licenses: [{ name: 'MIT', scope: 'Game code' }],
  recipe: {
    repository: 'https://example.test/integration',
    revision,
    path: 'recipe.json',
    sha256: 'b'.repeat(64),
    patches: [],
  },
  shims: [
    { package: '@gm/sdk', entry: '@gm/sdk/shim-example', version: '1.0.0-core.aaaaaaaaaaaa', coreRevision: revision },
  ],
  compatibility: {
    devices: ['Browser'],
    controls: ['Keyboard', 'Gamepad'],
    editor: 'Editable',
    saves: 'Supported',
    limitations: ['No multiplayer'],
  },
  verification: { date: '2026-12-01', evidence: 'https://example.test/evidence' },
};

export const supportedGame: SupportedGame = {
  id: 'example-game',
  title: 'Example game',
  description: 'An example integration.',
  media: [{ kind: 'image', url: 'https://example.test/image.png', alt: 'Example', credit: 'Example' }],
  releases: [
    release,
    {
      ...release,
      version: '0.9.0',
      compatibility: { ...release.compatibility, controls: ['Keyboard'], saves: 'Local only' },
    },
  ],
};
