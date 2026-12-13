// @vitest-environment node
import { BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js/lib/zip-core-native.js';
import { describe, expect, it, vi } from 'vitest';

import { type OwnedDataImport } from './store';
import { importOwnedDataZip } from './zip';

const data = 'synthetic marker for owned-data testing';
const declaration = {
  id: 'rct2',
  title: 'RollerCoaster Tycoon 2',
  accepts: ['zip' as const],
  detect: [{ path: 'Data/ch.dat' }],
  mount: '/RCT',
};

async function zip(paths: readonly string[], { level = 6, unixMode }: { level?: number; unixMode?: number } = {}) {
  const writer = new ZipWriter(new BlobWriter(), { useWebWorkers: false });
  for (const path of paths) await writer.add(path, new TextReader(data), { level, unixMode });
  return writer.close();
}

function storage() {
  const contents = new Map<string, string>();
  const importPack = vi.fn(async ({ files, packId, provenance, edition }: OwnedDataImport) => {
    const info = [];
    for (const file of files) {
      if ('blob' in file) throw new Error('ZIP payload must be streamed');
      const decoder = new TextDecoder();
      let text = '';
      await file.copyTo(async (chunk) => {
        text += decoder.decode(chunk, { stream: true });
      });
      contents.set(file.path, text + decoder.decode());
      info.push({ path: file.path, size: file.size });
    }
    return { packId, provenance, edition, files: info, importedAt: '2026-12-12', persistent: true };
  });
  return { importPack, contents };
}

describe('owned-data ZIP import', () => {
  it.each(['', 'RCT/'])('streams a deflated pack with the %j prefix into local storage', async (prefix) => {
    const store = storage();
    const archive = await zip([`${prefix}Data/ch.dat`, `${prefix}Obj/object.dat`]);
    const fetch = vi.spyOn(globalThis, 'fetch');
    try {
      const result = await importOwnedDataZip(archive, declaration, store);
      expect(result).toMatchObject({ packId: 'rct2', provenance: 'player-confirmed' });
      expect(store.contents).toEqual(
        new Map([
          ['Data/ch.dat', data],
          ['Obj/object.dat', data],
        ]),
      );
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      fetch.mockRestore();
    }
  });

  it('imports the wrapped game folder from a Finder ZIP without AppleDouble metadata', async () => {
    const store = storage();
    const archive = await zip(['__MACOSX/RCT/Data/._ch.dat', 'RCT/Data/ch.dat', 'RCT/Obj/object.dat']);
    await importOwnedDataZip(archive, declaration, store);
    expect(store.contents).toEqual(
      new Map([
        ['Data/ch.dat', data],
        ['Obj/object.dat', data],
      ]),
    );
  });

  it('checks the required marker before starting storage', async () => {
    const store = storage();
    await expect(importOwnedDataZip(await zip(['Data/other.dat']), declaration, store)).rejects.toThrow('Data/ch.dat');
    expect(store.importPack).not.toHaveBeenCalled();
  });

  it('detects the edition from the ZIP marker bytes', async () => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data));
    const store = storage();
    const result = await importOwnedDataZip(
      await zip(['RCT/Data/ch.dat']),
      {
        ...declaration,
        editions: [{ id: 'synthetic-edition', sha256: { 'Data/ch.dat': Buffer.from(digest).toString('hex') } }],
      },
      store,
    );
    expect(result.edition).toBe('synthetic-edition');
  });

  it('rejects ambiguous file names and links before reaching storage', async () => {
    const store = storage();
    await expect(importOwnedDataZip(await zip(['Data/ch.dat', 'Data/CH.dat']), declaration, store)).rejects.toThrow(
      /duplicate paths/i,
    );
    await expect(
      importOwnedDataZip(await zip(['Data/ch.dat'], { unixMode: 0o120777 }), declaration, store),
    ).rejects.toThrow(/unsupported file type/i);
    expect(store.importPack).not.toHaveBeenCalled();
  });

  it('checks the session again before handing any validated data to storage', async () => {
    const store = storage();
    const checkSession = vi
      .fn()
      .mockImplementationOnce(() => undefined)
      .mockImplementationOnce(() => {
        throw new Error('Session changed');
      });
    await expect(importOwnedDataZip(await zip(['Data/ch.dat']), declaration, store, checkSession)).rejects.toThrow(
      'Session changed',
    );
    expect(store.importPack).not.toHaveBeenCalled();
  });
});
