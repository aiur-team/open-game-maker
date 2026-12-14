// @vitest-environment node
import { readFile } from 'node:fs/promises';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { DECK_INSTALLER_NAME, downloadDeckInstaller } from './downloadDeckInstaller.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function mockDownload(origin: string, response: Response) {
  vi.useFakeTimers();
  const click = vi.fn();
  const link = { href: '', download: '', click, remove: vi.fn() };
  const append = vi.fn();
  const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:deck');
  const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const fetch = vi.fn().mockResolvedValue(response);
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('window', { location: { origin } });
  vi.stubGlobal('document', { createElement: vi.fn().mockReturnValue(link), body: { append } });

  return { append, click, createObjectURL, fetch, link, revokeObjectURL };
}

describe('Steam Deck installer download', () => {
  it('downloads the shipped Desktop Entry with the current HTTPS instance and reports its size', async () => {
    const template = await readFile(new URL('../../../public/deck/ogm-deck-install.desktop', import.meta.url), 'utf8');
    const origin = 'https://ogm.example:8443';
    const mocked = mockDownload(origin, new Response(template));

    const size = await downloadDeckInstaller();
    const file = mocked.createObjectURL.mock.calls[0]![0] as Blob;
    const contents = await file.text();

    expect(mocked.fetch).toHaveBeenCalledWith('/deck/ogm-deck-install.desktop', {
      redirect: 'error',
      signal: undefined,
    });
    expect(contents).toMatch(/^\[Desktop Entry\]\n/);
    expect(contents).toContain(`-- "${origin}"\n`);
    expect(contents).not.toContain('__OGM_ORIGIN__');
    expect(size).toBe(Buffer.byteLength(contents));
    expect(mocked.link).toMatchObject({ href: 'blob:deck', download: DECK_INSTALLER_NAME });
    expect(mocked.append).toHaveBeenCalledWith(mocked.link);
    expect(mocked.click).toHaveBeenCalledOnce();
    expect(mocked.link.remove).toHaveBeenCalledOnce();
    vi.runAllTimers();
    expect(mocked.revokeObjectURL).toHaveBeenCalledWith('blob:deck');
  });

  it.each([
    ['https://ogm.example', 404, '[Desktop Entry]\n__OGM_ORIGIN__'],
    ['https://ogm.example', 200, '<!doctype html><title>App</title>'],
    ['https://ogm.example', 200, '[Desktop Entry]\n__OGM_ORIGIN__ __OGM_ORIGIN__'],
    ['http://ogm.example', 200, '[Desktop Entry]\n__OGM_ORIGIN__'],
  ])('reports unusable installer responses without downloading a file (%s %s)', async (origin, status, body) => {
    const mocked = mockDownload(origin, new Response(body, { status }));

    await expect(downloadDeckInstaller()).rejects.toThrow();
    expect(mocked.click).not.toHaveBeenCalled();
  });

  it('skips the browser download after the sheet aborts the pending request', async () => {
    const mocked = mockDownload('https://ogm.example', new Response('[Desktop Entry]\n__OGM_ORIGIN__'));
    const controller = new AbortController();

    const pending = downloadDeckInstaller(controller.signal);
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(mocked.click).not.toHaveBeenCalled();
  });
});
