import type { Envelope } from '@ogm/contracts/bridge';
import type { Bridge } from '@ogm/iframe-bridge';
import { sanitizeDiagnostic } from './faults.js';
import type { SendEnvelope } from './host-api.js';

export function createBootSender(bridge: () => Pick<Bridge, 'send'>) {
  let nextId = 0;
  const sendEnvelope = (type: string, payload: unknown, replyTo?: string, id?: string) => {
    const safePayload =
      type === 'error' &&
      payload !== null &&
      typeof payload === 'object' &&
      'message' in payload &&
      typeof payload.message === 'string'
        ? { ...payload, message: sanitizeDiagnostic(payload.message) }
        : payload;
    const envelope: Envelope<string, unknown> = {
      v: 1,
      id: id ?? `sdk-${++nextId}`,
      t: type,
      payload: safePayload,
      ...(replyTo ? { replyTo } : {}),
    };
    return { id: envelope.id, delivery: bridge().send(envelope) };
  };
  const send: SendEnvelope = (type, payload, replyTo, id) => sendEnvelope(type, payload, replyTo, id).id;
  return { send, sendEnvelope };
}
