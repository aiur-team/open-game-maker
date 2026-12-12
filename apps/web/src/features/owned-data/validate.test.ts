// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { validateOwnedData } from './validate';

const requirements = {
  id: 'rct2',
  title: 'Example game',
  accepts: ['folder' as const],
  detect: [{ path: 'Data/ch.dat' }],
  mount: '/RCT',
};

const file = (path: string, data = 'synthetic') => ({ path, blob: new Blob([data]) });

async function digest(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

describe('player-owned data selection', () => {
  it('removes the selected folder name and detects an edition from marker content', async () => {
    const sha256 = await digest('invented marker');
    const selected = [file('RCT/Data/ch.dat', 'invented marker'), file('RCT/Obj/scenery.dat')];
    const result = await validateOwnedData(selected, {
      ...requirements,
      editions: [{ id: 'synthetic-edition', sha256: { 'Data/ch.dat': sha256 } }],
    });
    expect(result.edition).toBe('synthetic-edition');
    expect(result.files.map(({ path }) => path)).toEqual(['Data/ch.dat', 'Obj/scenery.dat']);
    expect(await result.files[0]!.blob.text()).toBe('invented marker');
  });

  it('keeps already-relative paths and rejects missing markers', async () => {
    const selected = [file('Data/ch.dat'), file('Data/extra.dat')];
    expect((await validateOwnedData(selected, requirements)).files.map(({ path }) => path)).toEqual([
      'Data/ch.dat',
      'Data/extra.dat',
    ]);
    await expect(validateOwnedData([file('wrong/file.dat')], requirements)).rejects.toThrow('Data/ch.dat');
  });

  it('does not identify an unsupported version as a supported one', async () => {
    await expect(
      validateOwnedData([file('Data/ch.dat', 'different marker')], {
        ...requirements,
        editions: [{ id: 'supported', sha256: { 'Data/ch.dat': await digest('expected') } }],
      }),
    ).rejects.toThrow(/edition/i);
  });

  it('continues past a nonmatching edition to find the correct one', async () => {
    const result = await validateOwnedData([file('Data/ch.dat', 'edition two')], {
      ...requirements,
      editions: [
        { id: 'one', sha256: { 'Data/ch.dat': await digest('edition one') } },
        { id: 'two', sha256: { 'Data/ch.dat': await digest('edition two') } },
      ],
    });
    expect(result.edition).toBe('two');
  });

  it('rejects unsafe paths and duplicates before storing or handing files to a game', async () => {
    for (const unsafe of [
      '/Data/ch.dat',
      '../Data/ch.dat',
      'Data/../Data/ch.dat',
      'Data\\ch.dat',
      'Data//ch.dat',
      'toString/ch.dat',
    ]) {
      await expect(validateOwnedData([file(unsafe)], requirements)).rejects.toThrow();
    }
    await expect(validateOwnedData([file('Data/ch.dat'), file('Data/ch.dat')], requirements)).rejects.toThrow();
    await expect(validateOwnedData([file('Data/ch.dat'), file('data/CH.dat')], requirements)).rejects.toThrow();
    await expect(validateOwnedData([file('Data/ch.dat'), file('data/other.dat')], requirements)).rejects.toThrow();
    await expect(validateOwnedData([file('Data'), file('Data/ch.dat')], requirements)).rejects.toThrow();
  });

  it('rejects overlarge inputs without reading their bytes', async () => {
    const oversized = new Blob(['tiny']);
    Object.defineProperty(oversized, 'size', { value: 5 * 1024 * 1024 * 1024 });
    await expect(validateOwnedData([{ path: 'Data/ch.dat', blob: oversized }], requirements)).rejects.toThrow(/size/i);
  });
});
