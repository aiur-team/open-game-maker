import type { Envelope } from '@ogm/contracts/bridge';
import { BRIDGE_MAX_BYTES } from '@ogm/contracts/bridge';
import { IMPORTED_SAVE_MAX_BYTES, isImportedSave, isSaveBytes } from '@ogm/contracts/browser';

import { BridgeError } from './errors.js';

const KIND = 'ogm.save.binary.v1';
const DIRECT = new Set(['save.write', 'save.restore']);
const REPLIES = new Set(['save.restored', 'save.captured']);
const REASONS = new Set(['pause', 'checkpoint', 'interval', 'hidden', 'manual', 'migration', 'update']);

export type SaveOrder = { stream: string; sequence: number };
export type WireSave = {
  kind: typeof KIND;
  type: string;
  reason?: string;
  metadata: string;
  bytes: Uint8Array;
  order?: SaveOrder;
};

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function saveOf(env: Envelope<string, unknown>): Record<string, unknown> | undefined {
  const payload = record(env.payload);
  if (DIRECT.has(env.t)) return payload;
  if (REPLIES.has(env.t)) return record(payload?.save);
  return undefined;
}

function usesWholeArrayBuffer(bytes: Uint8Array): boolean {
  return (
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength &&
    Object.prototype.toString.call(bytes.buffer) === '[object ArrayBuffer]'
  );
}

export function encodeBinarySave(env: Envelope<string, unknown>): WireSave | undefined {
  const save = saveOf(env);
  if (!isSaveBytes(save?.data)) return undefined;
  if (save.data.byteLength > IMPORTED_SAVE_MAX_BYTES) throw new BridgeError('too_large');
  if (!isImportedSave(save.data)) throw new TypeError('invalid binary save');
  const payload = record(env.payload)!;
  const cleanSave = { ...save, data: null };
  Reflect.deleteProperty(cleanSave, '_ogmOrder');
  const clean = { ...env, payload: DIRECT.has(env.t) ? cleanSave : { ...payload, save: cleanSave } };
  const metadata = JSON.stringify(clean);
  if (metadata.length > BRIDGE_MAX_BYTES) throw new BridgeError('too_large');
  const reason = env.t === 'save.write' && typeof save.reason === 'string' ? save.reason : undefined;
  // MessagePort clones the whole backing buffer, including bytes outside the view.
  const bytes = usesWholeArrayBuffer(save.data) ? save.data : new Uint8Array(save.data);
  return { kind: KIND, type: env.t, ...(reason ? { reason } : {}), metadata, bytes };
}

export function isBinarySaveWire(raw: unknown): raw is WireSave {
  const wire = record(raw);
  const order = wire?.order === undefined ? undefined : record(wire.order);
  return (
    !!wire &&
    wire.kind === KIND &&
    typeof wire.type === 'string' &&
    (DIRECT.has(wire.type) || REPLIES.has(wire.type)) &&
    (wire.reason === undefined || (typeof wire.reason === 'string' && REASONS.has(wire.reason))) &&
    typeof wire.metadata === 'string' &&
    (wire.order === undefined ||
      (!!order &&
        typeof order.stream === 'string' &&
        order.stream.length > 0 &&
        order.stream.length <= 100 &&
        Number.isSafeInteger(order.sequence) &&
        (order.sequence as number) > 0)) &&
    wire.metadata.length <= BRIDGE_MAX_BYTES &&
    isSaveBytes(wire.bytes) &&
    wire.bytes.byteLength <= IMPORTED_SAVE_MAX_BYTES &&
    usesWholeArrayBuffer(wire.bytes) &&
    isImportedSave(wire.bytes)
  );
}

export function decodeBinarySave(raw: unknown): Envelope<string, unknown> | null {
  if (!isBinarySaveWire(raw)) return null;
  const wire = raw;
  let env: Envelope<string, unknown>;
  try {
    env = JSON.parse(wire.metadata) as Envelope<string, unknown>;
  } catch {
    return null;
  }
  if (!record(env) || env.t !== wire.type) return null;
  const save = saveOf(env);
  if (!save || save.data !== null) return null;
  if (env.t === 'save.write' && save.reason !== wire.reason) return null;
  save.data = wire.bytes;
  if (wire.order) save._ogmOrder = wire.order;
  return env;
}

export function binaryReplyMatches(env: Envelope<string, unknown>, pendingType: string | undefined): boolean {
  if (env.t === 'save.captured') return !!env.replyTo && pendingType === 'save.capture';
  if (env.t === 'save.restored') return !!env.replyTo && pendingType === 'save.restore';
  return DIRECT.has(env.t) && !env.replyTo;
}
