// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';

import { parseOgmsync } from '@gm/device-sync';

import { collectDroppedFiles, filterCardFiles, readCardImport } from './card-files';

const fixture = fileURLToPath(new URL('../../../../../packages/device-sync/test/fixtures/OGM/', import.meta.url));
const archiveText = readFileSync(join(fixture, 'outbox/example.ogmsync'), 'utf8');

function cardFile(path: string, text: string): File {
  const file = new File([text], path.split('/').at(-1)!);
  Object.defineProperty(file, 'webkitRelativePath', { value: path });
  return file;
}

function fixtureFiles(prefix: string): File[] {
  return readdirSync(fixture, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      return cardFile(`${prefix}${relative(fixture, path).replaceAll('\\', '/')}`, readFileSync(path, 'utf8'));
    });
}

it('only reads allowed paths and serializes the same signed records as the companion sync file', async () => {
  const files = fixtureFiles('OGM/');
  const ignored = [
    'OGM/data/device.key',
    'OGM/data/credential.json',
    'OGM/pair.json',
    'OGM/data/seq',
    'OGM/games/rocket-run/current/game.js',
    'OGM/data/games/../../data/device.json',
  ].map((path) => cardFile(path, 'ignored fixture contents'));
  const neverRead = ignored.map((file) => vi.spyOn(file, 'text'));

  const publicFiles = filterCardFiles([...files, ...ignored]);
  expect(publicFiles).toHaveLength(8);
  expect(publicFiles.some(({ path }) => path.endsWith('/auto.json'))).toBe(true);

  const { body, rejectedRecords } = await readCardImport([...files, ...ignored]);
  const parsed = parseOgmsync(body);
  const archive = parseOgmsync(archiveText);
  expect(parsed.header).not.toHaveProperty('sig');
  expect(parsed.header).toEqual({ ...archive.header, sig: undefined });
  expect(parsed.records).toEqual(archive.records);
  expect(parsed.records.filter(({ type }) => type === 'score')).toHaveLength(41);
  expect(parsed.records.filter(({ type }) => type === 'save')).toHaveLength(4);
  expect(rejectedRecords).toBe(0);
  expect(body).not.toContain('ignored fixture contents');
  for (const spy of neverRead) expect(spy).not.toHaveBeenCalled();
});

it('accepts a data folder and a standalone sync file with its signed header', async () => {
  const files = fixtureFiles('').filter((file) => file.webkitRelativePath.startsWith('data/'));
  const archive = new File([archiveText], 'example.ogmsync');
  expect((await readCardImport([archive])).body).toBe(archiveText);
  expect(parseOgmsync((await readCardImport(files)).body).records).toEqual(parseOgmsync(archiveText).records);
});

it('counts malformed archive records without putting their contents in the upload', async () => {
  const header = archiveText.split('\n')[0];
  const archive = new File([`${header}\ninvalid record\n`], 'damaged.ogmsync');

  expect(await readCardImport([archive])).toMatchObject({ body: `${header}\n`, rejectedRecords: 1 });
});

it('keeps healthy records when a parsed archive record cannot be canonicalized', async () => {
  const { records } = parseOgmsync(archiveText);
  const save = records.find(({ type }) => type === 'save')!;
  const damaged = JSON.stringify({ ...save, data: { text: '\ud800' } });
  const archive = new File([archiveText, damaged, '\n'], 'damaged.ogmsync');

  expect(await readCardImport([archive])).toMatchObject({ body: archiveText, rejectedRecords: 1 });
});

it('counts a malformed complete score line and ignores a torn final line from the card', async () => {
  const folder = 'OGM/data/';
  const identity = readFileSync(join(fixture, 'data/device.json'), 'utf8');
  const files = [
    cardFile(`${folder}device.json`, identity),
    cardFile(`${folder}rocket-run/scores.jsonl`, 'invalid record\n{"v":'),
  ];

  const { body, rejectedRecords } = await readCardImport(files);
  expect(rejectedRecords).toBe(1);
  expect(parseOgmsync(body).records).toEqual([]);
  expect(body.trim().split('\n')).toHaveLength(1);
});

it('uses a readable backup and counts an unreadable primary save', async () => {
  const files = fixtureFiles('OGM/');
  const primary = files.find((file) => file.webkitRelativePath.endsWith('/auto.json'))!;
  const backup = cardFile(`${primary.webkitRelativePath}.bak`, await primary.text());
  vi.spyOn(primary, 'text').mockRejectedValue(new DOMException('Read failed', 'NotReadableError'));

  const { body, rejectedRecords } = await readCardImport([...files, backup]);
  expect(parseOgmsync(body).records).toEqual(parseOgmsync(archiveText).records);
  expect(rejectedRecords).toBe(1);
});

it('preserves distinct unsupported records for the server to store', async () => {
  const newer = [
    { v: 2, type: 'score', id: 'future:1', run: { seed: 123, additionalField: ['future data'] } },
    { v: 2, type: 'save', id: 'future:2', additionalField: { future: true } },
  ];
  const lines = newer.map((record) => `${JSON.stringify(record)}\n`);
  const archive = new File([archiveText, ...lines], 'example.ogmsync');
  const { body } = await readCardImport([archive]);
  expect(parseOgmsync(body).unsupported.map(({ raw }) => raw)).toEqual(newer);
});

it.each([
  { v: 2, type: 'score', deviceKey: 'fixture-only-private-key' },
  { v: 2, type: 'score', run: { seed: 'fixture-only-private-key' } },
  { v: 2, type: 'save', data: [{ deviceToken: 'fixture-only-device-token' }] },
])('rejects credentials embedded in unsupported records before an upload is prepared', async (record) => {
  const archive = new File([archiveText, JSON.stringify(record), '\n'], 'example.ogmsync');
  await expect(readCardImport([archive])).rejects.toThrow('This file contains device credentials.');
});

it('rejects credentials inside recognized v1 save data before an upload is prepared', async () => {
  const { header, records } = parseOgmsync(archiveText);
  const save = records.find(({ type }) => type === 'save');
  const record = { ...save, data: { state: [{ deviceKey: 'fixture-only-private-key' }] } };
  const text = `${JSON.stringify(header)}\n${JSON.stringify(record)}\n`;
  expect(parseOgmsync(text).records).toEqual([record]);

  const archive = new File([text], 'example.ogmsync');
  await expect(readCardImport([archive])).rejects.toThrow('This file contains device credentials.');
});

it('rejects an oversized selection before reading its kept files', async () => {
  const kept = cardFile('OGM/data/rocket-run/scores.jsonl', '');
  Object.defineProperty(kept, 'size', { value: 8 * 1024 * 1024 + 1 });
  const read = vi.spyOn(kept, 'text');

  await expect(readCardImport([kept])).rejects.toThrow('more than 8 MB');
  expect(read).not.toHaveBeenCalled();
});

it('refuses files from two cards before it reads either card', async () => {
  const first = cardFile('First/OGM/data/device.json', '');
  const second = cardFile('Second/OGM/data/device.json', '');
  const read = vi.spyOn(first, 'text');

  await expect(readCardImport([first, second])).rejects.toThrow('Choose one OGM folder');
  expect(read).not.toHaveBeenCalled();
});

it('opens only allowed file entries and keeps reading later directory batches', async () => {
  const device = {
    isFile: true,
    fullPath: '/OGM/data/device.json',
    file: vi.fn((resolve) => resolve(new File([], 'device.json'))),
  };
  const key = { isFile: true, fullPath: '/OGM/data/device.key', file: vi.fn() };
  const readEntries = vi
    .fn()
    .mockImplementationOnce((resolve) => resolve([key]))
    .mockImplementationOnce((resolve) => resolve([device]))
    .mockImplementationOnce((resolve) => resolve([]));
  const data = { isDirectory: true, fullPath: '/OGM/data', createReader: () => ({ readEntries }) };
  const games = { isDirectory: true, fullPath: '/OGM/games', createReader: vi.fn() };
  const batches = [[data, games], []];
  const directory = {
    isDirectory: true,
    fullPath: '/OGM',
    createReader: () => ({ readEntries: (resolve: (entries: unknown) => void) => resolve(batches.shift()) }),
  };
  const transfer = { items: [{ webkitGetAsEntry: () => directory }] } as unknown as DataTransfer;

  expect(await collectDroppedFiles(transfer)).toEqual([{ path: 'OGM/data/device.json', file: expect.any(File) }]);
  expect(readEntries).toHaveBeenCalledTimes(3);
  expect(device.file).toHaveBeenCalledOnce();
  expect(key.file).not.toHaveBeenCalled();
  expect(games.createReader).not.toHaveBeenCalled();
});
