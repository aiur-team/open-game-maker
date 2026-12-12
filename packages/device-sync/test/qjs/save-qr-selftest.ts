import type { SaveRecord } from '@ogm/contracts/scores';

import { utf8Encode } from '../../src/bytes.js';
import { canonicalize } from '../../src/jcs.js';
import { SaveQrCollector, decodeSaveQrEnvelope, decodeSaveQrStatic } from '../../src/save-qr-decode.js';
import { encodeSaveQrEnvelope, encodeSaveQrFrames, formatSaveQrStaticLink, renderSaveQr } from '../../src/save-qr.js';
import { verifyRecord } from '../../src/sign.js';
import { makeStore } from '../fixture.js';

function require(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function testSaveQr(save: SaveRecord, publicKey: Uint8Array) {
  const original = canonicalize(save);
  function checkRecord(decoded: SaveRecord | null, source: string): void {
    require(decoded && canonicalize(decoded) === original, `QuickJS ${source} changed the signed record`);
    require(verifyRecord(decoded, publicKey), `QuickJS ${source} signature did not verify`);
  }

  const envelope = encodeSaveQrEnvelope(save);
  require(envelope, 'QuickJS did not encode a save envelope');
  checkRecord(decodeSaveQrEnvelope(envelope), 'binary envelope');

  const urlPrefix = 'https://ogm.example/connect/save-claim#';
  const link = formatSaveQrStaticLink(envelope, urlPrefix);
  require(link, 'QuickJS did not encode a static save link');
  checkRecord(decodeSaveQrStatic(link, urlPrefix), 'static link');

  const frames = encodeSaveQrFrames(envelope);
  require(frames && frames.length > 1, 'QuickJS did not encode a multipart save');
  const qr = renderSaveQr(frames[0]!);
  require(qr && qr.length >= 21 && qr.length <= 57, 'QuickJS did not render a bounded save QR');
  const collector = new SaveQrCollector();
  let completions = 0;
  for (const frame of [...frames].reverse()) {
    const decoded = collector.push(frame);
    if (decoded) {
      checkRecord(decoded, 'animated QR');
      completions += 1;
    }
    require(collector.push(frame) === null, 'QuickJS duplicate frame completed twice');
  }
  require(completions === 1, 'QuickJS animated QR did not complete once');
  require(frames.every((frame) => collector.push(frame) === null), 'QuickJS repeated loop completed twice');

  return {
    payloadBytes: utf8Encode(canonicalize(save.data)).length,
    signedBytes: utf8Encode(original).length,
    envelopeBytes: envelope.length,
    frameCount: frames.length,
  };
}

const { store, scope } = makeStore();
store.writeSave({
  ...scope,
  slot: 'auto',
  reason: 'pause',
  baseRevision: 0,
  saveSchemaVersion: 1,
  data: { level: 2, checkpoint: '雪 ✨' },
});
const save = store.readSave(scope.gameId, scope.profileId, 'auto');
require(save, 'QuickJS save did not round trip through the device store');
const globals = globalThis as typeof globalThis & { saveQrResult?: object };
globals.saveQrResult = { ok: true, ...testSaveQr(save, store.identity.signer.publicKey) };
