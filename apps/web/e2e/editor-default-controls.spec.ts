import { expect, test, type Page } from '@playwright/test';

import { openShell } from './support/editor-shell';
import { gameFrame } from './support/visibility';

/* Core #3402: the maker opens the players' own controller designer in the editor, moves a button, and every player
   without a layout gets it there. The bridge fixture keeps each design it is sent, so the test sees what the game gets. */
type Fixture = { applies: { doc: { globals: Record<string, unknown> } }[] };
type Layout = Record<'portrait' | 'landscape', Record<string, { x: number; y: number }>>;

const inputs = {
  actions: { move: 'stick', block: 'button', potion: 'button' },
  controls: {
    gameplay: {
      layout: 'stick',
      stick: 'move',
      buttons: [
        { action: 'block', icon: 'block', label: 'Block', behavior: 'hold' },
        { action: 'potion', icon: 'heart', label: 'Potion', behavior: 'tap' },
      ],
    },
  },
};
const target = { x: 0.5, y: 0.34 };
const views = [
  { name: 'portrait', shape: 'portrait', width: 390, height: 844 },
  { name: 'landscape', shape: 'landscape', width: 844, height: 390 },
  /* A computer's window has no phone's shape, so its canvas is a phone on its side. */
  { name: 'desktop', shape: 'landscape', width: 1440, height: 900 },
] as const;

test.use({ serviceWorkers: 'block', hasTouch: true });

async function dragBlock(page: Page) {
  const canvas = page.locator('.ogm-design-canvas');
  await canvas.scrollIntoViewIfNeeded();
  const from = (await canvas.getByRole('img', { name: 'Button, Block', exact: true }).boundingBox())!;
  const area = (await canvas.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width * target.x, area.y + area.height * target.y, { steps: 8 });
  await page.mouse.up();
}

for (const { name, shape, ...viewport } of views)
  test(`a maker moves a button for every player on ${name}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    const api = await openShell(page, 'Goblin Cellar', { manifest: { inputs } });
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await dragBlock(page);

    await expect.poll(() => api.transactions.length).toBe(1);
    const [command] = api.transactions[0]!.commands;
    expect(command).toMatchObject({ op: 'set', control: 'host.controller', targets: 'global' });
    const layout = (command as unknown as { value: Layout }).value;
    expect(layout[shape]['button:block']!.x).toBeCloseTo(target.x, 1);
    expect(layout[shape]['button:block']!.y).toBeCloseTo(target.y, 1);
    await page.screenshot({ path: testInfo.outputPath(`editor-controls-${name}.png`) });

    /* The designer keeps its work once the change is saved. */
    await expect(page.locator('.ogm-design-canvas').getByRole('img', { name: 'Button, Block' })).toHaveAttribute(
      'style',
      /left: (49|50)/u,
    );
    await expect(page.getByRole('button', { name: 'Save as default' })).toBeEnabled();

    const game = gameFrame(page)!;
    const applies = await game.evaluate(() => (window as unknown as { __fixture: Fixture }).__fixture.applies);
    expect(applies.length).toBeGreaterThan(1);
    expect(applies.filter(({ doc }) => 'host.controller' in doc.globals)).toEqual([]);

    /* On a phone, Play in the editor shows the button where players get it: on the game, which ends above the chat. */
    if (name === 'desktop') return;
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    const block = page.locator('[data-action="block"]').first();
    await expect
      .poll(() =>
        block.evaluate((button) => {
          /* The designer's own button can leave the page just now: look again. */
          if (!button.parentElement) return [];
          const [box, screen] = [button.getBoundingClientRect(), button.parentElement.getBoundingClientRect()];
          const at = (start: number, size: number, from: number, of: number) => (start + size / 2 - from) / of;
          return [
            at(box.left, box.width, screen.left, screen.width),
            at(box.top, box.height, screen.top, screen.height),
          ];
        }),
      )
      .toEqual([target.x, target.y].map((value) => expect.closeTo(value, 1) as unknown));
    await page.screenshot({ path: testInfo.outputPath(`editor-play-${name}.png`) });
  });
