import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { decodeQaMedia } from '../src/qa-review-media.js';
import { settleMedia } from '../src/qa-review-checks.js';
import { detailFailures, NOTES, RUNNING_TITLE, summary } from '../src/qa-ticket-detail-e2e.js';

type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type Locator = Parameters<typeof detailFailures>[0];

// The task window's details as the app renders them (TaskDetails.tsx, VisualUpdates.tsx) with the E2E's fixture media, so
// the check sees what Kevin would on his phone: the summary, a picture, clip and sound that load, his verdict quoted, no
// sideways scroll.
const MEDIA = new URL('../qa/review-e2e/', import.meta.url);
const TYPES: Record<string, string> = { 'still.png': 'image/png', 'clip.mp4': 'video/mp4', 'sound.mp3': 'audio/mpeg' };
const ORIGIN = 'http://detail.test';

/** `before` is the details dialog of a build deployed before the task window. */
type Shape = { still?: string; quote?: boolean; wide?: boolean; summary?: string; before?: boolean };

function html({ still = 'still.png', quote = true, wide = false, summary, before = false }: Shape) {
  const note = summary ?? (before ? 'QA: building the forest backdrop.' : 'Capturing stills');
  const files = [
    `<img src="${still}" alt="Forest still" style="width:100%">`,
    '<video src="clip.mp4" controls playsinline muted style="width:100%"></video>',
    '<audio src="sound.mp3" controls style="width:100%"></audio>',
  ];
  return `<!doctype html><body style="margin:0">
<section role="dialog" aria-label="QA running ticket"><h2>QA running ticket</h2>
  ${before ? '' : '<img class="th" src="still.png" alt="">'}
  <div class="${before ? 'ticket-detail-body' : 'task-details'}" style="overflow-x:hidden;overflow-y:auto;width:360px">
    ${note && before ? `<p class="ticket-detail-summary">${note}</p>` : ''}
    ${
      before
        ? `<ul class="ticket-detail-media">${files.map((file) => `<li>${file}</li>`).join('')}</ul>`
        : `<div class="feed-grid">${files.map((file) => `<figure>${file}</figure>`).join('')}</div>`
    }
    ${wide ? '<div style="width:900px">wide</div>' : ''}
    <ol>${note && !before ? `<li class="event latest"><time>Now</time><span>${note}</span></li>` : ''}
    <li class="event"><time>Nov 17</time><span>Needs changes</span>${quote ? '<blockquote>QA: make it greener</blockquote>' : ''}</li></ol>
  </div>
</section></body>`;
}

let browser: Browser;
beforeAll(async () => {
  const { launch } = await import('@ogm/gm-verify');
  browser = await launch();
}, 60_000);
afterAll(async () => {
  await browser?.close();
});

async function failures(shape: Shape, settleMs = 10_000) {
  return withDetail(shape, async (dialog) => {
    await settleMedia(dialog, settleMs);
    return detailFailures(dialog, 'the running ticket', NOTES[RUNNING_TITLE]);
  });
}

async function withDetail<T>(shape: Shape, check: (dialog: Locator) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    await context.route(`${ORIGIN}/**`, (route) => {
      const file = new URL(route.request().url()).pathname.slice(1);
      if (file === 'index.html') return route.fulfill({ contentType: 'text/html', body: html(shape) });
      if (TYPES[file]) return route.fulfill({ contentType: TYPES[file], body: readFileSync(new URL(file, MEDIA)) });
      return route.fulfill({ status: 404, body: '' });
    });
    const tab = await context.newPage();
    await tab.goto(`${ORIGIN}/index.html`);
    return await check(tab.getByRole('dialog', { name: 'QA running ticket' }));
  } finally {
    await context.close();
  }
}

it('decodes real review media and rejects corrupt responses with plausible content types', async () => {
  const context = await browser.newContext();
  try {
    await context.route(`${ORIGIN}/**`, (route) => {
      const file = new URL(route.request().url()).pathname.slice(1);
      if (file === 'index.html') return route.fulfill({ contentType: 'text/html', body: '<body></body>' });
      const original = file.replace('bad-', '');
      if (TYPES[original])
        return route.fulfill({
          contentType: TYPES[original],
          body: file.startsWith('bad-') ? 'corrupt' : readFileSync(new URL(original, MEDIA)),
        });
      return route.fulfill({ status: 404, body: '' });
    });
    const page = await context.newPage();
    await page.goto(`${ORIGIN}/index.html`);
    for (const [mediaKind, file] of [
      ['still', 'still.png'],
      ['clip', 'clip.mp4'],
      ['audio', 'sound.mp3'],
    ] as const) {
      expect(await page.evaluate(decodeQaMedia, { mediaKind, mediaUrl: `${ORIGIN}/${file}` })).toBe(true);
      expect(await page.evaluate(decodeQaMedia, { mediaKind, mediaUrl: `${ORIGIN}/bad-${file}` })).toBe(false);
    }
  } finally {
    await context.close();
  }
}, 60_000);

describe('the ticket detail check', () => {
  it.each([false, true])('passes a detail with its summary, loaded media and the verdict quote', async (before) => {
    expect(await failures({ before })).toEqual([]);
  });

  it('fails on a broken picture, a missing quote, or a detail that scrolls sideways', async () => {
    expect(await failures({ still: 'gone.png' }, 2_000)).toContain(
      'the running ticket <img "Forest still" gone.png> did not load (naturalWidth 0)',
    );
    expect(await failures({ quote: false })).toEqual(['the running ticket: no verdict quote']);
    expect(await failures({ wide: true })).toEqual(['the running ticket: scrolls sideways']);
  });

  // The verdict quote starts "QA: " too (#875): matching the summary by its text found two elements, so the prod run's
  // wait failed in strict mode at every size, and a detail with no summary passed on the quote alone.
  it('finds the summary apart from a verdict quote with the same prefix', async () => {
    await withDetail({}, (dialog) => summary(dialog).waitFor({ timeout: 5_000 }));
    expect(await failures({ summary: '' })).toEqual(['the running ticket: no summary']);
  });

  // The task window has that line only when the agent has said something, so a wrong one is a wrong reading.
  it('fails when the line says something other than what this ticket was given', async () => {
    expect(await failures({ summary: 'Needs changes' })).toEqual([
      'the running ticket: says "Needs changes", not its summary',
    ]);
  });
});
