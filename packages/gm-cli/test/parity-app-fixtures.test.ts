import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { APP_FIXTURES } from '../src/look/parity-app-fixtures.js';

it("reaches NgLogo's sample state: the opening request waits, the creator's message gets the board word marks", () => {
  const fixture = APP_FIXTURES['new-game-logo']!;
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
  expect(APP_FIXTURES['new-game-logo-typed']?.head).toBe(fixture.head);
  // Kevin, 2026-12-19 removed the fonts dialog, so no fixture opens it.
  expect(APP_FIXTURES['new-game-logo-fonts']).toBeUndefined();
});
