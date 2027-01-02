import { expect, it } from 'vitest';

import { buildPrompt } from '../src/game-conversation/headless.js';

const prompt = (...names: string[]) =>
  buildPrompt(
    {
      ...{ scope: { kind: 'edit', branch: 'main' }, message: 'Make it bigger', recent: [] },
      images: names.map((name) => ({ name, mime: 'image/webp', bytes: new Uint8Array([1]) })),
    } as unknown as Parameters<typeof buildPrompt>[0],
    { title: 'Game' },
  );

// #4444: the app's picture comes last, and the agent must not thank anyone for attaching it.
it("tells the app's own picture of the game from what the person attached", () => {
  expect(prompt('shot.png')).toContain('The person attached an image to');
  expect(prompt('shot.png')).not.toContain('The app took it');
  expect(prompt('game-view.webp')).toContain('The image shown to you is the game as it looked');
  expect(prompt('game-view.webp')).not.toContain('The person attached');
  const both = prompt('shot.png', 'game-view.webp');
  expect(both).toContain('The person attached an image to');
  expect(both).toContain('The last image is the game as it looked');
});
