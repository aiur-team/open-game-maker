import { expect, it } from 'vitest';
import { classify } from '../../../scripts/assets/version-watch/classify.js';
import { parsePage } from '../../../scripts/assets/version-watch/stores/common.js';
import { storeForUrl } from '../../../scripts/assets/version-watch/stores/index.js';

it('extracts a version and detects a newer release without treating page edits as releases', () => {
  const found = parsePage(
    '<script>Version 999</script><table><tr><td>Version</td><td>3.8.0</td></tr></table><p>New assets &amp; fixes</p>',
  );
  expect(found.version).toBe('3.8.0');
  expect(found.text).toContain('New assets & fixes');
  const result = classify('3.7.0', null, found);
  expect(result.status).toBe('newer available');
  expect(classify('3.8.0', result.observation, { ...found, text: 'different advertisement' }).status).toBe('current');
  expect(classify('unknown', null, found).status).toBe('unknown');
});

it('only accepts known HTTPS store hosts', () => {
  expect(storeForUrl('https://creator.itch.io/game')).toBe('itch');
  expect(storeForUrl('https://kenney.nl/assets/thing')).toBe('kenney');
  expect(storeForUrl('https://syntystore.com/products/pack')).toBe('synty');
  expect(storeForUrl('https://itch.io.evil.test/game')).toBeNull();
  expect(storeForUrl('https://user:pass@kenney.nl/a')).toBeNull();
  expect(storeForUrl('http://kenney.nl/a')).toBeNull();
});

it('uses the newest itch devlog title and timestamp as release evidence', async () => {
  const { parse, parseDevlog } = await import('../../../scripts/assets/version-watch/stores/itch.js');
  const page = parse('<td>Updated</td><td><abbr title="27 November 2026 @ 08:11 UTC">today</abbr></td>');
  expect(page.updated).toBe('2026-11-27');
  const feed = parseDevlog(
    '<rss><item><title>Complete KayKit v8</title><pubDate>Fri, 27 Nov 2026 08:11:00 GMT</pubDate><description><![CDATA[<p>New models</p>]]></description></item><item><title>v7</title></item></rss>',
  );
  expect(feed.version).toBe('8');
  expect(feed.text).toContain('New models');
  expect(feed.updated).toBe('2026-11-27');
});

it('follows only same-origin store redirects', async () => {
  const { checkPage } = await import('../../../scripts/assets/version-watch/stores/index.js');
  const original = globalThis.fetch;
  try {
    let calls = 0;
    globalThis.fetch = async () =>
      ++calls === 1
        ? new Response(null, { status: 302, headers: { location: '/packages/canonical/1' } })
        : new Response('<table><tr><td>Version</td><td>3.8</td></tr></table>');
    expect((await checkPage('https://assetstore.unity.com/packages/slug/1')).version).toBe('3.8');
    expect(calls).toBe(2);
    globalThis.fetch = async () =>
      new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/private' } });
    await expect(checkPage('https://assetstore.unity.com/packages/slug/1')).rejects.toThrow('unsafe store redirect');
  } finally {
    globalThis.fetch = original;
  }
});

it('reads Unity product release details rather than the supported engine version', async () => {
  const { parse } = await import('../../../scripts/assets/version-watch/stores/unity.js');
  const page = parse(
    '<h4>Latest version</h4><div>1.4</div><h4>Latest release date</h4><div>Aug 7, 2024</div><h4>Original Unity version</h4><div>2022.3</div>',
  );
  expect(page.version).toBe('1.4');
  expect(page.updated).toBe('2024-08-07');
});

it('uses the newest dated Fab changelog rather than the initial listing date', async () => {
  const { parse } = await import('../../../scripts/assets/version-watch/stores/fab.js');
  const observation = parse(
    JSON.stringify({
      description: 'Pack description',
      changelogs: [
        { publishedAt: '2025-01-01T00:00:00Z', content: 'Initial release' },
        { publishedAt: '2026-11-02T00:00:00Z', content: '<p>Updated models</p>' },
      ],
    }),
  );
  expect(observation.updated).toBe('2026-11-02');
  expect(observation.text).toBe('Updated models');
  expect(observation.version).toBeNull();
});

it('detects newer dates even when no version or an unchanged version is available', () => {
  const first = { version: null, updated: '2026-11-02', text: 'Updated' };
  expect(classify('2026-11-01', null, first).status).toBe('newer available');
  const seen = { version: '8', updated: '2026-11-01', hash: 'old' };
  expect(classify('8', seen, { version: '8', updated: '2026-11-02', text: 'Updated' }).status).toBe('newer available');
});

it('does not let an older itch devlog override the product version', async () => {
  const { checkPage } = await import('../../../scripts/assets/version-watch/stores/index.js');
  const original = globalThis.fetch;
  try {
    let calls = 0;
    globalThis.fetch = async () =>
      ++calls === 1
        ? new Response('<table><tr><td>Version</td><td>9</td></tr></table>')
        : new Response('<rss><item><title>Pack v8</title><description>Older release</description></item></rss>');
    expect((await checkPage('https://creator.itch.io/pack')).version).toBe('9');
  } finally {
    globalThis.fetch = original;
  }
}, 30000);

it('does not call an installed update new when it was installed between checks', () => {
  const last = { version: '7', updated: '2026-11-01', hash: 'old' };
  expect(classify('8', last, { version: '8', updated: '2026-11-02', text: 'Release' }).status).toBe('current');
  expect(
    classify(
      '2026-11-02',
      { version: null, updated: '2026-11-01', hash: 'old' },
      { version: null, updated: '2026-11-02', text: 'Release' },
    ).status,
  ).toBe('current');
});
