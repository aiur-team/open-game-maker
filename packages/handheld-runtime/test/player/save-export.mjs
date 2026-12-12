import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { log } from 'node:console';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { DeviceStore, canonicalize, verifyRecord } from '@gm/device-sync/device';
import { nodePlatform } from '@gm/device-sync/node';
import { encodeSaveQrEnvelope, encodeSaveQrFrames } from '@gm/device-sync/save-qr';
import { SaveQrCollector } from '@gm/device-sync/save-qr-decode';
import { PNG } from 'pngjs';

import { scanQr } from '../../../device-sync/test/scan-qr.mjs';

const gameId = 'g_00000000000000000000000001';
const build = 'bld_00000000000000000000000001';
const firstProfile = 'prf_00000000000000000000000001';
const secondProfile = 'prf_00000000000000000000000002';
const slot = '2';
const appOrigin = 'https://app.ogm.invalid';
const scannerUrl = `${appOrigin}/connect/save-claim`;
const sampleBytes = Buffer.concat(
  Array.from({ length: 96 }, (_, index) => createHash('sha256').update(String(index)).digest()),
);
const match = {
  tick: 921,
  seed: 1801,
  board: '0'.repeat(195) + '01231',
  next: [3, 1, 2],
  paused: true,
  state: sampleBytes.subarray(0, 1900).toString('base64url'),
};

function snapshotData(root) {
  const data = join(root, 'data');
  return Object.fromEntries(
    readdirSync(data, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const path = join(entry.parentPath, entry.name);
        return [relative(data, path), createHash('sha256').update(readFileSync(path)).digest('hex')];
      }),
  );
}

function stageSave(root, data) {
  writeFileSync(join(root, 'app-origin'), `${appOrigin}\n`);
  const platform = { ...nodePlatform(root), now: () => new Date('2026-12-12T12:00:00.000Z') };
  const store = DeviceStore.open(platform, undefined, '0.4.0');
  const scope = {
    gameId,
    build,
    profileId: secondProfile,
    slot,
    reason: 'manual',
    saveSchemaVersion: 1,
    baseRevision: 3,
  };
  store.writeSave({ ...scope, profileId: firstProfile, data: { value: 'other profile' } });
  store.writeSave({ ...scope, slot: 'auto', data: { value: 'other slot' } });
  store.writeSave({ ...scope, data: { value: 'previous save' } });
  const record = store.writeSave({ ...scope, data });
  writeFileSync(
    join(root, 'data/remote.json'),
    JSON.stringify({
      v: 1,
      syncedThrough: 2,
      saves: [{ gameId, profileId: secondProfile, slotId: slot, headRevision: 3 }],
      bests: [],
      profiles: [],
    }),
  );
  const before = snapshotData(root);
  return {
    record,
    publicKey: store.identity.signer.publicKey,
    verifyUnchanged: () => assert.deepEqual(snapshotData(root), before, 'Export changed the card data'),
  };
}

function scan(path) {
  return scanQr(PNG.sync.read(readFileSync(path)));
}

export function verifySaveExport({ replay, scratch, settings, confirm, back, down }) {
  const buttons = [...settings, down, confirm, down, confirm, down, confirm, down, down];
  const capture = (tick, name) => ({ tick, path: join(scratch, `save-${name}.png`) });
  const slots = capture(72, 'slots');
  const landing = capture(84, 'landing');
  const waiting = capture(104, 'waiting');
  const firstFrameTick = 114;
  const ticksPerFrame = 15; // 250 ms at the native replay's 60 Hz clock.
  const animation = Array.from({ length: 13 }, (_, index) =>
    capture(firstFrameTick + ticksPerFrame * index, `loop-${index}`),
  );
  const cancelled = capture(310, 'cancelled');
  const rescan = capture(323, 'rescan');
  let fixture;
  replay({
    name: 'save-export-loop',
    screen: '640x480',
    buttons,
    presses: [
      { mask: confirm, tick: 74 },
      { mask: confirm, tick: 110 },
      { mask: back, tick: 304 },
      { mask: confirm, tick: 314 },
    ],
    captures: [slots, landing, waiting, ...animation, cancelled, rescan],
    tick: rescan.tick,
    prepare: (root) => {
      fixture = stageSave(root, match);
    },
  });

  assert.equal(scan(landing.path), scannerUrl);
  assert.deepEqual(readFileSync(landing.path), readFileSync(waiting.path), 'Frame loop started before confirmation');
  const envelope = encodeSaveQrEnvelope(fixture.record);
  assert.ok(envelope);
  const frames = encodeSaveQrFrames(envelope);
  assert.equal(frames?.length, 12, 'Near-cap fixture must fill the 12-frame budget');
  const scannedFrames = animation.slice(0, frames.length + 1).map(({ path }) => scan(path));
  assert.deepEqual(scannedFrames, [...frames, frames[0]], 'Native QR frames did not loop at 250 ms');
  const collector = new SaveQrCollector();
  const decoded = scannedFrames.map((frame) => collector.push(frame)).filter(Boolean);
  assert.deepEqual(decoded, [fixture.record], 'Native QR did not reconstruct the original signed record exactly once');
  assert.ok(verifyRecord(decoded[0], fixture.publicKey));
  assert.deepEqual(readFileSync(cancelled.path), readFileSync(slots.path), 'Cancel did not restore the slot selection');
  assert.equal(scan(rescan.path), scannerUrl);
  fixture.verifyUnchanged();
  log(
    `Native Player scanned a synthetic ${Buffer.byteLength(canonicalize(match))} B payload, ` +
      `${Buffer.byteLength(canonicalize(fixture.record))} B signed record and ${envelope.length} B envelope in ${frames.length} frames.`,
  );

  const overflow = capture(84, 'overflow');
  const overflowCancelled = capture(104, 'overflow-cancelled');
  replay({
    name: 'save-export-over-cap',
    screen: '640x480',
    buttons,
    presses: [
      { mask: confirm, tick: 74 },
      { mask: back, tick: 96 },
    ],
    captures: [overflow, overflowCancelled],
    tick: overflowCancelled.tick,
    prepare: (root) => {
      fixture = stageSave(root, { data: sampleBytes.toString('base64url') });
    },
  });
  assert.equal(encodeSaveQrEnvelope(fixture.record), null, 'Overflow fixture fits the envelope');
  assert.equal(scan(overflow.path), undefined, 'Overflow showed a scannable QR');
  assert.notDeepEqual(readFileSync(overflow.path), readFileSync(slots.path), 'Overflow did not show a fallback screen');
  assert.deepEqual(readFileSync(overflowCancelled.path), readFileSync(slots.path));
  fixture.verifyUnchanged();
  log('Native Player preserved the save, backup, sequence and sync cursor after rescan, cancel and overflow.');
}
