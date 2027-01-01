import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { gameManifestSchema } from '@ogm/contracts/game';
import { SceneDocSchema } from '@ogm/contracts';
import { EDITOR_FIXTURES, EDITOR_MANIFEST } from '../src/look/parity-app-editor.js';
import { appMocks, fixtureStream } from '../src/look/parity-app-fixtures.js';
import { LOGO_FIXTURES } from '../src/look/parity-app-logo.js';

it("reaches NgLogo's sample state: the opening request waits, the creator's message gets the board word marks", () => {
  const fixture = LOGO_FIXTURES['new-game-logo']!;
  const answer = fixture.post['/api/v1/new-game/logos'] as (body: unknown) => {
    id: string;
    status: string;
    options: { url: string }[];
  };
  expect(answer({ title: 'Cozy Adventure' })).toMatchObject({ id: 'first', status: 'pending' });
  expect(fixture.get?.['/api/v1/new-game/logos/first']).toMatchObject({ id: 'first', status: 'pending' });
  const ready = answer({ messages: ['Chunky storybook letters, warm orange and gold'] });
  expect(ready.status).toBe('ready');
  expect(ready.options.map(({ url }) => url)).toEqual([
    '/apps/web/design-parity/new-game-logo/cozy-adventure-a-option-390.png',
    '/apps/web/design-parity/new-game-logo/cozy-adventure-d-option-390.png',
  ]);
  // One image per word-mark slot and board width, so no slot shows another slot's image scaled.
  for (const width of [390, 1440])
    for (const name of ['a-preview', 'a-option', 'd-option'])
      expect(
        existsSync(
          fileURLToPath(
            new URL(
              `../../../apps/web/design-parity/new-game-logo/cozy-adventure-${name}-${width}.png`,
              import.meta.url,
            ),
          ),
        ),
        `${name}-${width}`,
      ).toBe(true);
  expect(LOGO_FIXTURES['new-game-logo-typed']?.head).toBe(fixture.head);
  // Kevin, 2026-12-19 removed the fonts dialog, so no fixture opens it.
  expect(LOGO_FIXTURES['new-game-logo-fonts']).toBeUndefined();
});

it('has the requests of every screen tied to its design, and the pictures they ask for', () => {
  const file = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
  const { screens } = JSON.parse(readFileSync(file('apps/web/design-parity/screens.json'), 'utf8')) as {
    screens: Record<string, { fixture: string }>;
  };
  for (const { fixture } of Object.values(screens)) {
    const mocks = JSON.stringify(appMocks(fixture)).replace(/sha256:([0-9a-f]{32})\1/g, '/_blob/$1');
    const pictures = mocks.match(/\/_blob\/[0-9a-f]+|\/docs\/design\/[^"]+/g) ?? [];
    expect(
      pictures.filter((path) => !existsSync(file(`docs/design/ux-canvas${path}`)) && !existsSync(file(path.slice(1)))),
      fixture,
    ).toEqual([]);
  }
});

it('sends a chat once, and nothing again to a reader that comes back', () => {
  const stream = (since: number) =>
    fixtureStream('new-game-talk-desktop', new URL(`http://127.0.0.1/api/v1/jobs/draft%3Ad1/chat?since=${since}`));
  expect(stream(0)?.match(/^data: /gm)).toHaveLength(3);
  expect(stream(3)).toBe('retry: 60000\n\n');
  expect(fixtureStream('new-game-vibe', new URL('http://127.0.0.1/api/v1/jobs/draft%3Ad1/chat'))).toBeUndefined();
});

it("opens the editor's stand-in game and its scenes in today's editor, not in the one for older games", () => {
  /* The app drops categories it can't read and opens the older editor. */
  expect(gameManifestSchema.safeParse(EDITOR_MANIFEST).error).toBeUndefined();
  for (const [name, { get = {} }] of Object.entries(EDITOR_FIXTURES)) {
    const saved = Object.entries(get).filter(([path]) => /\/editor\/scenes\/./.test(path));
    expect(saved, name).toHaveLength(3);
    for (const [path, scene] of saved)
      expect(SceneDocSchema.safeParse((scene as { doc: unknown }).doc).error, path).toBeUndefined();
  }
});
