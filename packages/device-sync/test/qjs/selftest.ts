import { DeviceStore, canonicalize, memoryPlatform, readJsonl, verifyRecord, writeOgmsync } from '../../src/device.js';
import { decodeScoreClaim, scoreClaimQr, scoreClaimUrl } from '../../src/qr.js';

const globals = globalThis as typeof globalThis & {
  hx29Vectors: string;
  hx29Result?: object;
  crypto?: unknown;
};

function require(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

require(globals.crypto === undefined, 'QuickJS test must exercise the portable signing path');
const vectors = JSON.parse(globals.hx29Vectors) as [string, string][];
for (const [input, canonical] of vectors) require(canonicalize(JSON.parse(input)) === canonical, 'JCS output differs');

let byte = 0;
const platform = memoryPlatform({
  random: (count) => Uint8Array.from({ length: count }, () => ++byte & 255),
  now: () => new Date('2026-12-12T12:00:00Z'),
});
const store = DeviceStore.open(platform, undefined, 'ogm-qjs/0.31');
const scope = { gameId: 'g-quickjs', profileId: store.profiles()[0]!.profileId, build: 'build-1' };
const path = '/OGM/data/g-quickjs/scores.jsonl';
const start = Date.now();
const first = store.appendScore({ ...scope, board: 'high', value: 10 });
const signMilliseconds = Date.now() - start;
const verifyStart = Date.now();
require(verifyRecord(first, store.identity.signer.publicKey), 'QuickJS signature did not verify');
const verifyMilliseconds = Date.now() - verifyStart;
const appOrigin = 'https://ogm.example';
const claimUrl = scoreClaimUrl(appOrigin, first);
require(canonicalize(decodeScoreClaim(claimUrl.split('#')[1]!)) ===
  canonicalize(first), 'QuickJS QR lost score fields');
const qrSize = scoreClaimQr(appOrigin, first).length;
require(qrSize >= 21 && qrSize <= 93, 'QuickJS did not encode a bounded QR');
store.appendScore({ ...scope, board: 'high', value: 20 });
store.appendScore({ ...scope, board: 'high', value: 30 });
platform.fs.appendText(path, '{"type":"sco');
require(readJsonl(platform.fs.readText(path)!).tornTail, 'Torn score tail was treated as a commit');
store.appendScore({ ...scope, board: 'high', value: 40 });
require(!readJsonl(platform.fs.readText(path)!).tornTail, 'Failed to repair torn score tail');
store.writeSave({ ...scope, slot: 'auto', reason: 'pause', baseRevision: 0, saveSchemaVersion: 1, data: { level: 2 } });
require(store.readSave(scope.gameId, scope.profileId, 'auto') !== null, 'QuickJS save did not round trip');

const exported = writeOgmsync(store);
require(!exported.includes(platform.fs.readText('/OGM/data/device.key')!), 'Device archive exposed a signing seed');
require(exported.trimEnd().split('\n').length === 6, 'Device archive lost a record');
globals.hx29Result = {
  ok: true,
  scores: 4,
  saves: 1,
  jcsVectors: vectors.length,
  qrSize,
  signMilliseconds,
  verifyMilliseconds,
};
