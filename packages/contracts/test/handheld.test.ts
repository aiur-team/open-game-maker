import { readdirSync } from 'node:fs';

import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { toJSONSchema } from 'zod';

import { DevicePatchSchema } from '../src/devices.js';
import {
  comparePlayerVersions,
  deviceLibraryPath,
  exportResponseSchema,
  exportsPath,
  handheldGameStampSchema,
  handheldLibrarySchema,
  handheldSchemas,
  MINI_BUNDLE_MAX_BYTES,
  MINI_PAK_HARD_MAX_BYTES,
  ogmPakManifestSchema,
  type HandheldGameStamp,
  type HandheldLibrary,
  type ExportResponse,
  type OgmPakManifest,
} from '../src/handheld.js';
import { loadJson } from './helpers.js';

const fixtureDirectory = new URL('../fixtures/handheld/', import.meta.url);
const validFiles = readdirSync(fixtureDirectory, { withFileTypes: true })
  .flatMap((entry) =>
    entry.isDirectory()
      ? readdirSync(new URL(`${entry.name}/`, fixtureDirectory)).map((file) => `${entry.name}/${file}`)
      : [entry.name],
  )
  .filter((file) => file.endsWith('.json'))
  .sort();

function stemOf(file: string): keyof typeof handheldSchemas {
  return `handheld.${file.split(/[./]/)[0]}.v1` as keyof typeof handheldSchemas;
}

const invalidCases = [
  ['export-blocked.empty-blockers.json', 'details.blockers'],
  ['export-blocked.invalid-license.json', 'details.blockers.1.license'],
  ['export-compat.missing-shareable.json', 'checks.2.modes.shareable'],
  ['export-request.unknown-target.json', 'target'],
  ['export-response.partial-release.json', 'releaseId'],
  ['export-response.shareable-with-pairing.json', 'includesPairing'],
  ['game-stamp.invalid-game-id.json', 'gameId'],
  ['game-stamp.partial-release.json', 'releaseId'],
  ['library.duplicate-game.json', 'games.1.gameId'],
  ['library.invalid-game-hash.json', 'games.0.sha256'],
  ['library.invalid-game-url.json', 'games.0.url'],
  ['library.invalid-runtime-url.json', 'runtime.url'],
  ['library.invalid-runtime-version.json', 'runtime.version'],
  ['library.partial-release.json', 'games.0.releaseId'],
  ['pak-manifest.duplicate-board.json', 'scoreboards.1.key'],
  ['pak-manifest.includes-build-id.json', 'buildId'],
  ['pak-manifest.invalid-score-unit.json', 'scoreboards.0.unit'],
  ['pak-manifest.missing-entry.json', 'files.game.js'],
  ['pak-manifest.missing-rom.json', 'files.rom/LanternLab.gba'],
  ['pak-manifest.over-save-cap.json', 'saves.maxBytes'],
  ['pak-manifest.over-size-cap.json', 'sizeBytes'],
  ['pak-manifest.path-escape.json', 'files.../evil.js'],
  ['pak-manifest.size-mismatch.json', 'sizeBytes'],
  ['pak-manifest.trailing-dot.json', 'files.assets./jump.mp3'],
  ['pak-manifest.wrong-logical-width.json', 'logical.w'],
  ['player-release.invalid-source-commit.json', 'sources.quickjsNg'],
] as const;

describe('handheld fixtures', () => {
  it('covers every emitted schema and negative fixture', () => {
    expect([...new Set(validFiles.map(stemOf))].sort()).toEqual(Object.keys(handheldSchemas).sort());
    const negativeFiles = readdirSync(new URL('../fixtures/handheld-negative/', import.meta.url));
    expect(negativeFiles.filter((file) => file.endsWith('.json')).sort()).toEqual(
      invalidCases.map(([file]) => file).sort(),
    );
  });

  it.each(validFiles)('round-trips %s', (file) => {
    const schema = handheldSchemas[stemOf(file)];
    const fixture = loadJson(`fixtures/handheld/${file}`);
    const parsed = schema.parse(fixture);
    expect(schema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(fixture);
  });

  it.each(invalidCases)('rejects %s at %s', (file, expectedPath) => {
    const schema = handheldSchemas[stemOf(file)];
    const result = schema.safeParse(loadJson(`fixtures/handheld-negative/${file}`));
    expect(result.success).toBe(false);
    const issue = result.error?.issues[0];
    const path = issue?.code === 'unrecognized_keys' ? [...issue.path, ...issue.keys] : issue?.path;
    expect(path?.join('.')).toBe(expectedPath);
  });

  it.each(Object.entries(handheldSchemas))('schemas/%s.json is current and accepts its fixtures', (stem, schema) => {
    const expected = {
      ...toJSONSchema(schema, { target: 'draft-2020-12' }),
      $id: `https://open-game-maker-2000.local/schemas/${stem}.json`,
    };
    const ajv = new Ajv2020.default({ allErrors: true, strict: true, strictRequired: false, allowUnionTypes: true });
    addFormats.default(ajv);
    const validate = ajv.compile(expected);
    for (const file of validFiles.filter((file) => stemOf(file) === stem)) {
      expect(validate(loadJson(`fixtures/handheld/${file}`)), `${file}: ${JSON.stringify(validate.errors)}`).toBe(true);
    }
    expect(loadJson(`schemas/${stem}.json`)).toEqual(expected);
  });
});

describe('handheld contract', () => {
  it('accepts game-manifest board keys in the export', () => {
    const manifest = loadJson<OgmPakManifest>('fixtures/handheld/pak-manifest/ogm.json');
    const key = `high_score_${'x'.repeat(53)}`;
    const scoreboards = [{ key, title: 'High score', order: 'desc', unit: 'points' }];
    expect(ogmPakManifestSchema.parse({ ...manifest, scoreboards }).scoreboards).toEqual(scoreboards);
  });

  it('accepts an installed game before it has a release', () => {
    const unreleased = loadJson<HandheldGameStamp>('fixtures/handheld/game-stamp.json');
    delete unreleased.releaseId;
    delete unreleased.releaseSeq;
    delete unreleased.version;
    expect(handheldGameStampSchema.parse(unreleased)).toEqual(unreleased);
  });

  it('keeps the library readable when no Player release is available', () => {
    const fixture = loadJson<HandheldLibrary>('fixtures/handheld/library.json');
    const library = { ...fixture, runtime: null };
    expect(handheldLibrarySchema.parse(library)).toEqual(library);
  });

  it('accepts device names allowed by pairing and Settings in the library', () => {
    const fixture = loadJson<HandheldLibrary>('fixtures/handheld/library.json');
    const { name } = DevicePatchSchema.parse({ name: 'M'.repeat(60) });
    const library = { ...fixture, device: { ...fixture.device, name } };
    expect(handheldLibrarySchema.parse(library)).toEqual(library);
  });

  it('accepts the export API’s origin-relative download URL', () => {
    const fixture = loadJson<ExportResponse>('fixtures/handheld/export-response.json');
    const response = { ...fixture, url: `/api/v1${exportsPath(fixture.gameId, fixture.exportId)}/download` };
    expect(exportResponseSchema.parse(response)).toEqual(response);
  });

  it('accepts the stable game ID assigned to a fork in all handheld contracts', () => {
    const gameId = 'g_01JF8Z9C3E5G7J9K1M3N5P7Q9R';
    const stamp = { ...loadJson<HandheldGameStamp>('fixtures/handheld/game-stamp.json'), gameId };
    expect(handheldGameStampSchema.parse(stamp)).toEqual(stamp);

    const response = loadJson<ExportResponse>('fixtures/handheld/export-response.json');
    response.url = response.url.replace(response.gameId, gameId);
    response.gameId = gameId;
    expect(exportResponseSchema.parse(response)).toEqual(response);

    const library = loadJson<HandheldLibrary>('fixtures/handheld/library.json');
    const game = library.games[0];
    game.url = game.url.replace(game.gameId, gameId);
    game.gameId = gameId;
    expect(handheldLibrarySchema.parse(library)).toEqual(library);
  });

  it('rejects a registered user ID in a game stamp', () => {
    const stamp = loadJson<HandheldGameStamp>('fixtures/handheld/game-stamp.json');
    const result = handheldGameStampSchema.safeParse({ ...stamp, gameId: stamp.gameId.replace(/^g_/u, 'u_') });

    expect(result.error?.issues[0]?.path).toEqual(['gameId']);
  });

  it.each(['https://ogm.example', ''])('rejects a download URL for a different export (%s)', (origin) => {
    const response = loadJson<ExportResponse>('fixtures/handheld/export-response.json');
    response.url = `${origin}/api/v1${exportsPath(response.gameId, 'exp_01JF8Z9C3E5G7J9K1M3N5P7Q9S')}/download`;
    const result = exportResponseSchema.safeParse(response);
    expect(result.error?.issues[0]?.path).toEqual(['url']);
  });

  it('requires HTTP for an absolute export download URL', () => {
    const response = loadJson<ExportResponse>('fixtures/handheld/export-response.json');
    response.url = response.url.replace('http:', 'ftp:');
    const result = exportResponseSchema.safeParse(response);
    expect(result.error?.issues[0]?.path).toEqual(['url']);
  });

  it('rejects a download filename containing a path', () => {
    const fixture = loadJson<ExportResponse>('fixtures/handheld/export-response.json');
    const result = exportResponseSchema.safeParse({ ...fixture, fileName: '../game.zip' });
    expect(result.error?.issues[0]?.path).toEqual(['fileName']);
  });

  it('accepts archive overhead beyond the Mini payload budget', () => {
    const archiveSize = MINI_BUNDLE_MAX_BYTES + 12_288;
    const stamp = loadJson<HandheldGameStamp>('fixtures/handheld/game-stamp.json');
    expect(handheldGameStampSchema.safeParse({ ...stamp, pakSizeBytes: archiveSize }).success).toBe(true);

    const library = loadJson<HandheldLibrary>('fixtures/handheld/library.json');
    const games = [{ ...library.games[0], sizeBytes: archiveSize }];
    expect(handheldLibrarySchema.safeParse({ ...library, games }).success).toBe(true);
  });

  it('accepts a Mini pak payload in the S7 warning band', () => {
    const fixture = loadJson<OgmPakManifest>('fixtures/handheld/pak-manifest/ogm.json');
    const entry = fixture.files['game.js']!;
    entry.size += MINI_PAK_HARD_MAX_BYTES - fixture.sizeBytes;
    fixture.sizeBytes = MINI_PAK_HARD_MAX_BYTES;
    expect(ogmPakManifestSchema.parse(fixture)).toEqual(fixture);
  });

  it('accepts exactly the approved Mini pak dimension pairs in both schemas', () => {
    const fixture = loadJson<OgmPakManifest>('fixtures/handheld/pak-manifest/ogm.json');
    const emitted = loadJson<object>('schemas/handheld.pak-manifest.v1.json');
    const validate = new Ajv2020.default({ strictRequired: false }).compile(emitted);
    const approved = [
      { w: 320, h: 240 },
      { w: 640, h: 480 },
      { w: 752, h: 560 },
    ];

    for (const { w } of approved) {
      for (const { h } of approved) {
        const expected = approved.some((size) => size.w === w && size.h === h);
        const manifest = { ...fixture, logical: { w, h } };
        expect(ogmPakManifestSchema.safeParse(manifest).success, `${w}×${h} in Zod`).toBe(expected);
        expect(validate(manifest), `${w}×${h} in JSON Schema`).toBe(expected);
      }
    }
  });

  it.each(['ogmpak.json', 'Game.JSON', 'game.json/nested.txt'])('reserves installed metadata path %s', (path) => {
    const fixture = loadJson<OgmPakManifest>('fixtures/handheld/pak-manifest/ogm.json');
    const files = { ...fixture.files, [path]: fixture.files['rights.json'] };
    const result = ogmPakManifestSchema.safeParse({ ...fixture, files });
    expect(result.error?.issues[0]?.path).toEqual(['files', path]);
  });

  it.each(['Assets/JUMP.MP3', 'Assets/other.mp3', 'assets', 'game.js/extra.txt'])(
    'rejects conflicting pak member %s',
    (path) => {
      const fixture = loadJson<OgmPakManifest>('fixtures/handheld/pak-manifest/ogm.json');
      const member = fixture.files['rights.json'];
      const files = { ...fixture.files, [path]: member };
      const result = ogmPakManifestSchema.safeParse({ ...fixture, files, sizeBytes: fixture.sizeBytes + member.size });
      expect(result.error?.issues[0]?.path).toEqual(['files', path]);
    },
  );

  it('rejects a reserved record key before it can disappear from the pak file list', () => {
    const fixture = loadJson<OgmPakManifest>('fixtures/handheld/pak-manifest/ogm.json');
    const path = '__proto__';
    const files = { ...fixture.files, [path]: { ...fixture.files['rights.json'], size: 0 } };
    const result = ogmPakManifestSchema.safeParse({ ...fixture, files });
    expect(result.error?.issues[0]?.path).toEqual(['files', path]);
  });

  it('compares Player versions numerically', () => {
    expect(comparePlayerVersions('0.10.0', '0.9.9')).toBe(1);
    expect(comparePlayerVersions('0.9.9', '0.10.0')).toBe(-1);
    expect(comparePlayerVersions('0.3.1', '0.3.1')).toBe(0);
  });

  it('builds handheld API paths', () => {
    expect(exportsPath('g_x')).toBe('/games/g_x/exports');
    expect(exportsPath('g_x', 'exp_y')).toBe('/games/g_x/exports/exp_y');
    expect(deviceLibraryPath()).toBe('/devices/me/library');
  });
});
