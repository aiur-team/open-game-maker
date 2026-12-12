import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

import type { SaveRecord } from '@ogm/contracts/scores';
import jsQR from 'jsqr';
import { describe, expect, it } from 'vitest';

import { b64uDecode, canonicalize, chainHash, signRecord, verifyRecord } from '../src/device.js';
import { parseOgmsync, readDataTree } from '../src/parser.js';
import { decodeSaveQrEnvelope, decodeSaveQrStatic, SaveQrCollector } from '../src/save-qr-decode.js';
import {
  encodeSaveQrEnvelope,
  encodeSaveQrFrames,
  encodeSaveQrStatic,
  formatSaveQrStaticLink,
  renderSaveQr,
  SAVE_QR_MAX_ENVELOPE_BYTES,
  SAVE_QR_MAX_INFLATED_BYTES,
} from '../src/save-qr.js';
import { makeStore } from './fixture.js';

const prefix = 'https://ogm.example/save-qr/v#';
const fixtureRoot = new URL('./fixtures/OGM/', import.meta.url);
const savePath = 'data/g_00000000000000000000000001/saves/prf_00000000000000000000000001/auto.json';

function fixture(path: string): string {
  return readFileSync(new URL(path, fixtureRoot), 'utf8');
}

function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('Expected a save or QR representation');
  return value;
}

function rawEnvelope(json: string | Uint8Array, level = 9): Buffer {
  return Buffer.concat([Buffer.of(1), deflateRawSync(json, { level })]);
}

function signedSave(data: unknown) {
  const { store, scope } = makeStore();
  const record = store.writeSave({
    ...scope,
    slot: 'auto',
    reason: 'pause',
    baseRevision: 3,
    saveSchemaVersion: 1,
    data,
  });
  return { record, signer: store.identity.signer };
}

function renderAndScan(text: string) {
  const matrix = required(renderSaveQr(text));
  const quietZone = 4;
  const pixelsPerModule = 5;
  const size = (matrix.length + quietZone * 2) * pixelsPerModule;
  const rgba = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (matrix[Math.floor(y / pixelsPerModule) - quietZone]?.[Math.floor(x / pixelsPerModule) - quietZone]) {
        const index = (y * size + x) * 4;
        rgba.fill(0, index, index + 3);
      }
    }
  }
  return { modules: matrix.length, text: jsQR(rgba, size, size)?.data };
}

describe('save QR', () => {
  it('preserves the same signature and record digest as the existing SD tree and sync archive', () => {
    const tree = readDataTree([{ path: `OGM/${savePath}`, text: fixture(savePath) }]);
    const archive = parseOgmsync(fixture('outbox/example.ogmsync'));
    const record = required(tree.records.find((entry): entry is SaveRecord => entry.type === 'save'));
    const publicKey = b64uDecode(required(archive.header).publicKey);
    const canonical = canonicalize(record);
    const wire = required(encodeSaveQrEnvelope(record));
    expect(archive.records.find(({ id }) => id === record.id)).toStrictEqual(record);
    expect(wire[0]).toBe(1);
    expect(inflateRawSync(wire.subarray(1)).toString('utf8')).toBe(canonical);

    const staticLink = required(formatSaveQrStaticLink(wire, prefix));
    expect(staticLink).toBe(prefix + Buffer.from(wire).toString('base64url'));
    expect(encodeSaveQrStatic(wire, prefix)).toBeNull();
    const collector = new SaveQrCollector();
    const frames = required(encodeSaveQrFrames(wire));
    const lastFrame = required(frames.at(-1));
    expect(lastFrame.length).toBeLessThan(311);
    expect(renderAndScan(lastFrame)).toEqual({ modules: 57, text: lastFrame });
    const complete = frames.map((frame) => collector.push(frame)).filter(Boolean);
    expect(complete).toHaveLength(1);
    for (const restored of [
      decodeSaveQrEnvelope(rawEnvelope(canonical)),
      decodeSaveQrStatic(staticLink, prefix),
      ...complete,
    ]) {
      expect(restored).toStrictEqual(record);
      expect(chainHash(required(restored))).toBe(chainHash(record));
      expect(verifyRecord(required(restored), publicKey)).toBe(true);
    }
  });

  it('fits exactly 2,292 bytes in twelve alphanumeric frames and requests fallback above that', () => {
    expect(SAVE_QR_MAX_ENVELOPE_BYTES).toBe(2_292);
    const { record, signer } = signedSave('');
    // An uncompressed final DEFLATE block has five header bytes, plus the envelope version byte.
    const room = SAVE_QR_MAX_ENVELOPE_BYTES - Buffer.byteLength(canonicalize(record)) - 6;
    const atLimit = signRecord({ ...record, data: 'x'.repeat(room) }, signer);
    const wire = rawEnvelope(canonicalize(atLimit), 0);
    expect(wire).toHaveLength(2_292);
    const id = createHash('sha256').update(wire).digest('hex').slice(0, 12).toUpperCase();
    const frames = required(encodeSaveQrFrames(wire));
    expect(frames).toHaveLength(12);
    for (const [index, frame] of frames.entries()) {
      expect(frame).toHaveLength(311);
      expect(frame.startsWith(`OGS1/${id}/${String(index + 1).padStart(2, '0')}/12:`)).toBe(true);
    }
    expect(renderAndScan(frames[0]!)).toEqual({ modules: 57, text: frames[0] });
    const collector = new SaveQrCollector();
    for (const frame of frames.slice(0, -1)) expect(collector.push(frame)).toBeNull();
    expect(collector.push(frames[11]!)).toStrictEqual(atLimit);
    const aboveLimit = signRecord({ ...record, data: 'x'.repeat(room + 1) }, signer);
    const oversized = rawEnvelope(canonicalize(aboveLimit), 0);
    expect(oversized).toHaveLength(2_293);
    expect(encodeSaveQrFrames(oversized)).toBeNull();
    expect(decodeSaveQrEnvelope(oversized)).toBeNull();

    const noise = Buffer.concat(
      Array.from({ length: 96 }, (_, index) => createHash('sha256').update(String(index)).digest()),
    ).toString('base64url');
    const { record: bulky } = signedSave(noise);
    expect(rawEnvelope(canonicalize(bulky)).length).toBeGreaterThan(2_292);
    expect(encodeSaveQrEnvelope(bulky)).toBeNull();
  });

  it('fits a 137-byte envelope with a 30-byte static URL prefix and rejects 138 bytes', () => {
    expect(prefix).toHaveLength(30);
    const wire = Buffer.alloc(137, 0xa5);
    wire[0] = 1;
    const url = required(encodeSaveQrStatic(wire, prefix));
    expect(url).toHaveLength(213);
    expect(url).toBe(prefix + wire.toString('base64url'));
    expect(renderAndScan(url)).toEqual({ modules: 57, text: url });
    expect(encodeSaveQrStatic(Buffer.concat([wire, Buffer.of(0)]), prefix)).toBeNull();
  });

  it('requires a configured HTTP(S) URL with an empty fragment', () => {
    const wire = Uint8Array.of(1, 0);
    const local = 'http://[::1]:3000/connect/save-claim?mode=qr#';
    expect(encodeSaveQrStatic(wire, local)).toBe(local + 'AQA');
    for (const badPrefix of [
      'https://?#',
      'https://ogm.example:65536/#',
      'https://ogm.example@another.example/#',
      'https://ogm.example\\path/#',
      'https://ogm.example/##',
      'https://ogm.example/',
    ]) {
      expect(formatSaveQrStaticLink(wire, badPrefix)).toBeNull();
    }
  });

  it('collects reordered frames and duplicates exactly once and withholds incomplete transfers', () => {
    const data = JSON.parse('{"name":"雪🧩","levels":[1,2,3],"__proto__":{"checkpoint":2}}') as unknown;
    const { record, signer } = signedSave(data);
    const frames = required(encodeSaveQrFrames(required(encodeSaveQrEnvelope(record))));
    expect(frames.length).toBeGreaterThan(1);
    const collector = new SaveQrCollector();
    for (const frame of frames.slice(1).reverse()) {
      expect(collector.push(frame)).toBeNull();
      expect(collector.push(frame)).toBeNull();
    }
    const restored = required(collector.push(frames[0]!));
    expect(restored).toStrictEqual(record);
    expect(verifyRecord(restored, signer.publicKey)).toBe(true);
    for (const frame of frames) expect(collector.push(frame)).toBeNull();
  });

  it('rejects a conflicting slot, mixed transfers and an assembled envelope with a wrong hash', () => {
    const { record } = signedSave({ level: 1 });
    const { record: other } = signedSave({ level: 2 });
    const frames = required(encodeSaveQrFrames(required(encodeSaveQrEnvelope(record))));
    const otherFrames = required(encodeSaveQrFrames(required(encodeSaveQrEnvelope(other))));
    const [first, ...rest] = frames;
    const differentDigit = first![24] === '0' ? '1' : '0';
    const conflictingFirst = first!.slice(0, 24) + differentDigit + first!.slice(25);
    const sequences = [
      [first!, conflictingFirst, ...rest],
      [first!, ...otherFrames, ...rest],
      [conflictingFirst, ...rest],
      frames.map((frame) => frame.replace(/^OGS1\/[0-9A-F]{12}/u, 'OGS1/000000000000')),
    ];
    for (const sequence of sequences) {
      const collector = new SaveQrCollector();
      for (const frame of sequence) expect(collector.push(frame)).toBeNull();
    }
  });

  it('rejects malformed Base45 frames and Base64url links', () => {
    const { record } = signedSave({ level: 1 });
    const wire = required(encodeSaveQrEnvelope(record));
    const [first, ...rest] = required(encodeSaveQrFrames(wire));
    const header = first!.slice(0, 24);
    for (const frame of [
      first!.replace('/01/', '/00/'),
      first!.replace(/\/\d{2}:/u, '/13:'),
      header + first!.slice(24, -3),
      header + '_' + first!.slice(25),
      header + ':::' + first!.slice(27),
      first! + '0',
    ]) {
      const collector = new SaveQrCollector();
      for (const part of [frame, ...rest]) expect(collector.push(part)).toBeNull();
    }
    const url = required(formatSaveQrStaticLink(wire, prefix));
    for (const link of [prefix, prefix + '!', prefix + 'AB', url + '=', url + '\n', url.slice(0, -4)]) {
      expect(decodeSaveQrStatic(link, prefix)).toBeNull();
    }
    expect(decodeSaveQrStatic(url, 'https://different.example/#')).toBeNull();
  });

  it('rejects truncated, invalid, trailing and unsupported envelopes', () => {
    const { record } = signedSave({ label: 'a' });
    const json = canonicalize(record);
    const wire = rawEnvelope(json);
    const nonfinal = Buffer.from(wire);
    expect(nonfinal[1]! & 1).toBe(1);
    nonfinal[1] = nonfinal[1]! & 0xfe;
    const stored = rawEnvelope(json, 0);
    expect(decodeSaveQrEnvelope(stored)).toStrictEqual(record);
    stored[4] = stored[4]! ^ 1; // Corrupt NLEN without changing the stored JSON bytes.
    const badUtf8 = Buffer.from(json);
    badUtf8[badUtf8.indexOf('"label":"a"') + '"label":"'.length] = 0xff;
    for (const invalid of [
      wire.subarray(0, -1),
      nonfinal,
      stored,
      Buffer.concat([wire, Buffer.of(0)]),
      Buffer.concat([Buffer.of(2), wire.subarray(1)]),
      rawEnvelope(badUtf8),
      rawEnvelope(json.slice(0, -1)),
      rawEnvelope(canonicalize({ ...record, sig: undefined })),
      rawEnvelope(canonicalize({ ...record, type: 'score' })),
    ]) {
      expect(decodeSaveQrEnvelope(invalid)).toBeNull();
    }
  });

  it('enforces the inflated byte cap independently from valid, small compressed envelopes', () => {
    expect(SAVE_QR_MAX_INFLATED_BYTES).toBe(65_536);
    const { record, signer } = signedSave('');
    const room = SAVE_QR_MAX_INFLATED_BYTES - Buffer.byteLength(canonicalize(record));
    const atLimit = signRecord({ ...record, data: 'x'.repeat(room) }, signer);
    const overLimit = signRecord({ ...record, data: 'x'.repeat(room + 1) }, signer);
    const atLimitBytes = rawEnvelope(canonicalize(atLimit));
    const overLimitBytes = rawEnvelope(canonicalize(overLimit));
    expect(verifyRecord(overLimit, signer.publicKey)).toBe(true);
    expect(inflateRawSync(overLimitBytes.subarray(1))).toHaveLength(SAVE_QR_MAX_INFLATED_BYTES + 1);
    expect(overLimitBytes.length).toBeLessThan(SAVE_QR_MAX_ENVELOPE_BYTES);
    expect(decodeSaveQrEnvelope(atLimitBytes)).toStrictEqual(atLimit);
    expect(decodeSaveQrEnvelope(overLimitBytes)).toBeNull();
    expect(encodeSaveQrEnvelope(atLimit)).not.toBeNull();
    expect(encodeSaveQrEnvelope(overLimit)).toBeNull();
  });
});
