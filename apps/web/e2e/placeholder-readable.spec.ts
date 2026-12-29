import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';

// The creator on #3744, about the light theme: "cant read progress percents bars … might need to lighten up card BGs".
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });

const STYLES = 'glow silk dawn aurora halo beams horizon bokeh nebula dunes mesh eclipse'.split(' ');
const workers = [
  { ticket: '41', title: 'Forest road', state: 'in-progress', percent: 55 },
  { ticket: '969', title: 'Dusk and torch', state: 'human-review', percent: 80 },
];

/* Runs in the page: both cards in all twelve pairs of colours, each with its text and bar taken off the light behind them. */
const paintEvery = ({ style, width }: { style: string; width: number }) => {
  const cards = [...document.querySelectorAll<HTMLElement>('.ogm-work-card:not(#every *):has(.ogm-work-card-percent)')];
  document.querySelector('#every')?.remove();
  const every = document.createElement('div');
  every.id = 'every';
  every.style.cssText =
    'position:fixed;inset:0;z-index:2147483647;display:flex;flex-wrap:wrap;align-content:start;gap:4px;background:var(--ogm-ground-night)';
  cards[0]!.closest('main')!.append(every);
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const rgb = (colour: string) => {
    canvas.fillStyle = colour;
    canvas.fillRect(0, 0, 1, 1);
    return [...canvas.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  };
  return Array.from({ length: 24 }, (_, index) => {
    const height = width === 160 ? 160 : cards[index % 2]!.getBoundingClientRect().height;
    const card = cards[index % 2]!.cloneNode(true) as HTMLElement;
    card.style.cssText = `flex:none;width:${width}px;height:${height}px`;
    const light = card.querySelector<HTMLElement>('[data-fallback]')!;
    light.dataset.style = style;
    light.dataset.fallback = String(Math.floor(index / 2));
    delete light.dataset.turned;
    every.append(card);
    const percent = card.querySelector<HTMLElement>('.ogm-work-card-percent')!;
    const bar = card.querySelector<HTMLElement>('.ogm-glass-progress')!;
    const box = (part: HTMLElement) => {
      const { x, y, width, height } = part.getBoundingClientRect();
      return [x, y, width, height].map(Math.round);
    };
    const inside = ([x, y, width, height]: number[]) => [x! + 4, y! + 2, width! - 8, height! - 4];
    const result = {
      name: `${style} #${light.dataset.fallback} ${percent.dataset.tone}`,
      text: { box: box(percent), colour: rgb(getComputedStyle(percent).color) },
      /* Clear of the bar's round ends and its edge. */
      bar: { box: inside(box(bar)), colour: rgb(getComputedStyle(bar.firstElementChild!).backgroundColor) },
    };
    percent.style.visibility = 'hidden';
    (bar.firstElementChild as HTMLElement).style.visibility = 'hidden';
    return result;
  });
};

/* Runs in the page: each part's least contrast with any pixel behind it. */
const leastContrast = async ({ shot, parts }: { shot: string; parts: ReturnType<typeof paintEvery> }) => {
  const image = new Image();
  image.src = `data:image/png;base64,${shot}`;
  await image.decode();
  const canvas = Object.assign(document.createElement('canvas'), {
    width: image.width,
    height: image.height,
  });
  const context = canvas.getContext('2d')!;
  context.drawImage(image, 0, 0);
  const luminance = (colour: ArrayLike<number>) =>
    [0.2126, 0.7152, 0.0722].reduce((sum, weight, index) => {
      const value = colour[index]! / 255;
      return sum + weight * (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    }, 0);
  const worst = ({ box, colour }: { box: number[]; colour: number[] }) => {
    const { data } = context.getImageData(box[0]!, box[1]!, box[2]!, box[3]!);
    const own = luminance(colour);
    let least = 21;
    for (let at = 0; at < data.length; at += 4) {
      const behind = luminance(data.subarray(at, at + 3));
      least = Math.min(least, (Math.max(own, behind) + 0.05) / (Math.min(own, behind) + 0.05));
    }
    return Math.round(least * 10) / 10;
  };
  return parts.map(({ name, text, bar }) => ({ name, text: worst(text), bar: worst(bar) }));
};

for (const theme of ['dark', 'light', 'prism'])
  for (const view of ['list', 'kanban'])
    test(`the percent and bar can be read on every placeholder: ${view}, ${theme}`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'this case sets its own viewport');
      test.slow();
      await page.addInitScript((value) => localStorage.setItem('ogm.theme', value), theme);
      await installAuthRoutes(page, { signedIn: true });
      await mockGamesRoutes(page);
      const game = '**/api/v1/games/dusk-helm';
      const answers: [string, object][] = [
        ['**/api/v1/games', { games: [{ id: 'dusk-helm', title: 'Dusk Helm', ownerId: 'u1' }] }],
        ['**/api/v1/jobs?*', { jobs: [] }],
        [`${game}/workers?activity=1`, { workers }],
        [`${game}/tickets/completed`, { tickets: [] }],
        [`${game}/tickets/*/detail?activity=1`, { media: [] }],
        [`${game}/review-rounds?*`, { rounds: [] }],
        [`${game}/build-order`, { features: [] }],
      ];
      for (const [url, json] of answers) await page.route(url, (route) => route.fulfill({ json }));
      await page.goto(`/all/activity?game=dusk-helm&view=${view}`);
      await expect(page.locator('.ogm-work-card-percent')).toHaveCount(2);
      /* Room for all of them, still narrower than the desktop layout. */
      const width = view === 'list' ? 362 : 160;
      await page.setViewportSize({ width: 990, height: view === 'list' ? 1200 : 860 });

      const found = [];
      for (const style of STYLES) {
        const parts = await page.evaluate(paintEvery, { style, width });
        const shot = (await page.screenshot()).toString('base64');
        found.push(...(await page.evaluate(leastContrast, { shot, parts })));
      }
      expect(found).toHaveLength(12 * 24);
      const least = (part: 'text' | 'bar') => Math.min(...found.map((card) => card[part]));
      testInfo.annotations.push({
        type: 'least contrast',
        description: `percent ${least('text')}, bar ${least('bar')}`,
      });
      expect(found.filter(({ text, bar }) => text < 4.5 || bar < 3)).toEqual([]);
    });
