import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { inspectOptions, openGameReviews } from '../src/qa-review-card-steps.js';

type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;

const MEDIA = new URL('../qa/review-e2e/', import.meta.url);
const TYPES: Record<string, string> = { 'still.png': 'image/png', 'clip.mp4': 'video/mp4', 'sound.mp3': 'audio/mpeg' };
const ORIGIN = 'http://review-card.test';

type Fault = { question?: string; thumbnail?: string; viewer?: string; order?: string; fade?: boolean };

// The review card's markup as the app renders it (GlassReviewCard, ReviewCardViewer): thumbnails on the card, and a
// viewer that holds the option's picture, clip or sound with its votes.
const html = ({
  question = 'QA: which one?',
  thumbnail = '',
  viewer = '',
  order = 'ABC',
  fade = false,
}: Fault) => `<!doctype html><body>
<article data-review-card>
  <h3>${question}</h3>
  ${[...'ABC']
    .map(
      (letter) => `<div class="cell"><button aria-label="Open ${letter}: Option" style="width:120px;height:90px">
        ${letter === 'A' ? `<img src="still.png" alt="Picture" width="100" height="60" style="${thumbnail}">` : '<span>Option</span>'}
      </button></div>`,
    )
    .join('')}
</article>
<style>@keyframes show { from, to { opacity: 0 } }</style>
<div class="review-viewer-root" style="position:fixed;inset:0;background:#000;${fade ? 'animation:show .6s' : ''}" hidden>
  <div class="vw-m" style="position:relative"></div>
  <button>Needs changes</button><button aria-label="Close">x</button>
</div>
<script>
  const media = {
    A: '<img src="still.png" alt="Picture" width="300" height="180">',
    B: '<video src="clip.mp4" controls playsinline autoplay muted loop width="300"></video>',
    C: '<audio controls src="sound.mp3" aria-label="Sound"></audio>',
  };
  const viewer = document.querySelector('.review-viewer-root');
  document.querySelectorAll('.cell button').forEach((button, index) => button.addEventListener('click', () => {
    const letter = 'ABC'[index];
    viewer.querySelector('.vw-m').innerHTML = media['${order}'[index]] + '<i style="${viewer}"></i>' +
      ['up', 'down'].map((vote) => '<button aria-label="' + letter + ', thumbs ' + vote + '">v</button>').join('');
    viewer.hidden = false;
  }));
  viewer.querySelector('[aria-label="Close"]').addEventListener('click', () => { viewer.hidden = true; });
</script></body>`;

let browser: Browser;

beforeAll(async () => {
  const { launch } = await import('@ogm/gm-verify');
  // eslint-disable-next-line no-restricted-properties
  browser = await launch(process.env.GM_VERIFY_SOFTWARE_GL === '1');
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

async function inspect(fault: Fault = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    await context.route(`${ORIGIN}/**`, (route) => {
      const file = new URL(route.request().url()).pathname.slice(1);
      if (file === '') return route.fulfill({ contentType: 'text/html', body: html(fault) });
      return route.fulfill({ contentType: TYPES[file]!, body: readFileSync(new URL(file, MEDIA)) });
    });
    const page = await context.newPage();
    await page.goto(`${ORIGIN}/`);
    const seen: string[] = [];
    await inspectOptions(page, page.locator('[data-review-card]'), 'QA: which one?', 3, async (letter) => {
      seen.push(letter);
    });
    return seen;
  } finally {
    await context.close();
  }
}

it('visits every option of a card whose picture, clip and sound can be seen', async () => {
  expect(await inspect()).toEqual(['A', 'B', 'C']);
});

it('fails when the files load but the creator cannot see them', async () => {
  await expect(inspect({ thumbnail: 'opacity:0' })).rejects.toThrow('option A on the card media is not on screen');
  await expect(inspect({ viewer: 'position:absolute;inset:0;background:#000' })).rejects.toThrow(
    'option A media is not on screen',
  );
});

it('fails when an option shows another option’s media, or the card another question', async () => {
  await expect(inspect({ order: 'BAC' })).rejects.toThrow('option A does not show its img');
  await expect(inspect({ question: 'Another question' })).rejects.toThrow('QA: which one?');
});

it('waits for a viewer that fades in', async () => {
  const seen = await inspect({ fade: true });
  expect(seen).toEqual(['A', 'B', 'C']);
});

it('opens a game’s reviews by its id, and says which card is missing', async () => {
  const context = await browser.newContext();
  const opened: string[] = [];
  let questions = ['QA review round', 'QA: which one?', 'Another question'];
  await context.route(`${ORIGIN}/**`, (route) => {
    opened.push(new URL(route.request().url()).pathname);
    const cards = questions.map((question) => `<article data-review-card><h3>${question}</h3></article>`).join('');
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html><body>${cards}</body>` });
  });
  try {
    const page = await context.newPage();
    await openGameReviews(page, ORIGIN, 'g_qa');
    expect(opened).toEqual(['/g_qa/review']);
    questions = ['QA review round'];
    await expect(openGameReviews(page, ORIGIN, 'g_qa', 500)).rejects.toThrow('wait for review card QA: which one?');
  } finally {
    await context.close();
  }
});
