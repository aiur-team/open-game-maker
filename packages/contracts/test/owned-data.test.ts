import { describe, expect, it } from 'vitest';

import { gameManifestSchema, ownedDataPathSchema } from '../src/game.js';
import { loadJson } from './helpers.js';
import { emittedValidator } from './json-schema.js';

const manifest = () => loadJson<Record<string, unknown>>('fixtures/game.v1.json');
const schema = emittedValidator('game.v1');
const hashA = 'a'.repeat(64);
const hashB = 'b'.repeat(64);
const declaration = () => ({
  id: 'example',
  title: 'Example game',
  accepts: ['folder', 'files'],
  detect: [{ path: 'Data/marker.dat' }],
  editions: [
    { id: 'one', sha256: { 'Data/marker.dat': hashA } },
    { id: 'two', sha256: { 'Data/marker.dat': hashB } },
  ],
  mount: '/RCT',
});

const withData = (ownedData: unknown) => ({ ...manifest(), ownedData });

describe('owned data declaration', () => {
  it('accepts a declaration with version markers in both validators and keeps legacy manifests valid', () => {
    const filenamesWithSpaces = {
      ...declaration(),
      detect: [{ path: 'Data Files/track 01.dat' }],
      editions: [{ id: 'one', sha256: { 'Data Files/track 01.dat': hashA } }],
    };
    for (const value of [manifest(), withData(declaration()), withData(filenamesWithSpaces)]) {
      expect(gameManifestSchema.safeParse(value).success).toBe(true);
      expect(schema(value)).toBe(true);
    }
  });

  it('rejects embedded data, extra fields, and malformed declarations in both validators', () => {
    for (const bad of [
      { ...declaration(), data: [1, 2, 3] },
      { ...declaration(), detect: [{ path: 'Data/marker.dat', bytes: 'secret' }] },
      { ...declaration(), editions: [{ id: 'one', sha256: { 'Data/marker.dat': 'abc' } }] },
      { ...declaration(), id: '../another' },
      { ...declaration(), accepts: [] },
      { ...declaration(), detect: [] },
      { ...declaration(), mount: '/' },
      { ...declaration(), detect: [{ path: '/absolute' }] },
      { ...declaration(), detect: [{ path: 'Data/../secret' }] },
      { ...declaration(), detect: [{ path: 'Data/./secret' }] },
      { ...declaration(), detect: [{ path: 'Data//secret' }] },
      { ...declaration(), detect: [{ path: 'Data\\secret' }] },
      { ...declaration(), detect: [{ path: 'Data/secret\u0000.dat' }] },
      { ...declaration(), mount: '/RCT/../persistent' },
      { ...declaration(), mount: '/persistent/saves' },
      { ...declaration(), mount: '/HOME/data' },
      { ...declaration(), mount: '/TmP/data' },
      { ...declaration(), title: 'Example\nGame' },
    ]) {
      const value = withData(bad);
      expect(gameManifestSchema.safeParse(value).success, JSON.stringify(bad)).toBe(false);
      expect(schema(value), JSON.stringify(bad)).toBe(false);
    }
  });

  it('rejects duplicate markers, inputs, editions and ambiguous edition hashes at runtime', () => {
    for (const bad of [
      { ...declaration(), accepts: ['files', 'files'] },
      { ...declaration(), detect: [{ path: 'Data/marker.dat' }, { path: 'Data/marker.dat' }] },
      { ...declaration(), detect: [{ path: 'Data/marker.dat' }, { path: 'DATA/MARKER.DAT' }] },
      {
        ...declaration(),
        editions: [
          { id: 'one', sha256: { 'Data/marker.dat': hashA } },
          { id: 'one', sha256: { 'Data/marker.dat': hashB } },
        ],
      },
      {
        ...declaration(),
        editions: [
          { id: 'one', sha256: { 'Data/marker.dat': hashA } },
          { id: 'two', sha256: { 'Data/marker.dat': hashA } },
        ],
      },
      { ...declaration(), editions: [{ id: 'one', sha256: {} }] },
      { ...declaration(), editions: [{ id: 'one', sha256: { 'not-declared.dat': hashA } }] },
      {
        ...declaration(),
        detect: [{ path: 'Data/a.dat' }, { path: 'Data/b.dat' }],
        editions: [
          { id: 'one', sha256: { 'Data/a.dat': hashA } },
          { id: 'two', sha256: { 'Data/b.dat': hashB } },
        ],
      },
    ]) {
      expect(gameManifestSchema.safeParse(withData(bad)).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('rejects marker paths that cannot coexist as files', () => {
    const { editions: _editions, ...withoutEditions } = declaration();
    for (const paths of [
      ['Data', 'data/marker.dat'],
      ['Data/marker.dat', 'data'],
      ['Café', 'Cafe\u0301/marker.dat'],
      ['Data/a.dat', 'data/b.dat'],
    ]) {
      const value = withData({ ...withoutEditions, detect: paths.map((path) => ({ path })) });
      expect(gameManifestSchema.safeParse(value).success, JSON.stringify(paths)).toBe(false);
    }
  });

  it('rejects dot segments after Unicode line separators in both validators', () => {
    const { editions: _editions, ...withoutEditions } = declaration();
    for (const path of ['Data/\u2028/../secret', 'Data/\u2029/./secret']) {
      const value = withData({ ...withoutEditions, detect: [{ path }] });
      expect(ownedDataPathSchema.safeParse(path).success, JSON.stringify(path)).toBe(false);
      expect(gameManifestSchema.safeParse(value).success, JSON.stringify(path)).toBe(false);
      expect(schema(value), JSON.stringify(path)).toBe(false);
    }
    for (const mount of ['/RCT/\u2028/../../home', '/RCT/\u2029/./saves']) {
      const value = withData({ ...withoutEditions, mount });
      expect(gameManifestSchema.safeParse(value).success, JSON.stringify(mount)).toBe(false);
      expect(schema(value), JSON.stringify(mount)).toBe(false);
    }
    const valid = withData({ ...withoutEditions, detect: [{ path: 'Data/\u2028name.dat' }] });
    expect(gameManifestSchema.safeParse(valid).success).toBe(true);
    expect(schema(valid)).toBe(true);
  });

  it('emits JSON schema bounds for duplicate inputs and empty or oversized edition maps', () => {
    const manyHashes = Object.fromEntries(Array.from({ length: 33 }, (_, index) => [`Data/${index}.dat`, hashA]));
    for (const bad of [
      { ...declaration(), accepts: ['files', 'files'] },
      { ...declaration(), detect: [{ path: 'Data/marker.dat' }, { path: 'Data/marker.dat' }] },
      { ...declaration(), editions: [{ id: 'one', sha256: {} }] },
      { ...declaration(), editions: [{ id: 'one', sha256: manyHashes }] },
    ]) {
      expect(schema(withData(bad)), JSON.stringify(bad)).toBe(false);
    }
  });

  it('rejects prototype-sensitive names anywhere in paths and mounts, in both validators', () => {
    for (const segment of ['__proto__', 'constructor', 'prototype', 'CONSTRUCTOR', 'toString', '__lookupGetter__']) {
      for (const path of [segment, `Data/${segment}`, `${segment}/marker.dat`, `Data/${segment}/marker.dat`]) {
        expect(ownedDataPathSchema.safeParse(path).success, path).toBe(false);
        const { editions: _editions, ...withoutEditions } = declaration();
        const value = withData({ ...withoutEditions, detect: [{ path }] });
        expect(gameManifestSchema.safeParse(value).success, path).toBe(false);
        expect(schema(value), path).toBe(false);
        const mount = withData({ ...withoutEditions, mount: `/${path}` });
        expect(gameManifestSchema.safeParse(mount).success, path).toBe(false);
        expect(schema(mount), path).toBe(false);
      }
    }
    expect(ownedDataPathSchema.safeParse('Data/constructor.dat').success).toBe(true);
  });

  it('rejects case and Unicode-equivalent duplicate marker names', () => {
    const { editions: _editions, ...withoutEditions } = declaration();
    const value = withData({
      ...withoutEditions,
      detect: [{ path: 'Data/Café.dat' }, { path: 'data/Cafe\u0301.dat' }],
    });
    expect(gameManifestSchema.safeParse(value).success).toBe(false);
  });

  it('rejects unpaired surrogates and overlong components while keeping valid Unicode filenames', () => {
    const { editions: _editions, ...withoutEditions } = declaration();
    for (const path of ['Data/\ud800.dat', 'Data/\udc00.dat', 'a'.repeat(256), '😀'.repeat(128)]) {
      expect(ownedDataPathSchema.safeParse(path).success, JSON.stringify(path)).toBe(false);
      const value = withData({ ...withoutEditions, detect: [{ path }] });
      expect(gameManifestSchema.safeParse(value).success, JSON.stringify(path)).toBe(false);
      // JSON Schema counts Unicode code points rather than UTF-16 code units; astral-only lengths need Zod too.
      if (path !== '😀'.repeat(128)) expect(schema(value), JSON.stringify(path)).toBe(false);
    }
    for (const mount of ['/RCT/\ud800', '/RCT/\udc00']) {
      const value = withData({ ...withoutEditions, mount });
      expect(gameManifestSchema.safeParse(value).success).toBe(false);
      expect(schema(value)).toBe(false);
    }
    for (const path of ['Data/😀.dat', '😀'.repeat(127) + 'x']) {
      expect(ownedDataPathSchema.safeParse(path).success).toBe(true);
      expect(schema(withData({ ...withoutEditions, detect: [{ path }] }))).toBe(true);
    }
  });

  it('rejects canonically equivalent reserved names when normalizing path segments', () => {
    expect(ownedDataPathSchema.safeParse('Data/__looKupgetter__/file').success).toBe(false);
    const { editions: _editions, ...withoutEditions } = declaration();
    expect(gameManifestSchema.safeParse(withData({ ...withoutEditions, mount: '/RCT/__looKupgetter__' })).success).toBe(
      false,
    );
  });
});
