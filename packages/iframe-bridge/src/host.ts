import type { Envelope } from '@ogm/contracts/bridge';
import { offlineHelloId } from './offline.js';
import { waitForHello } from './port.js';
import type { Bridge, Validator } from './types.js';
export interface HostBridgeOptions {
  gameOrigin: string;
  opaqueOrigin?: boolean;
  offlineNonce?: string;
  validate: Validator;
  onMessage: (env: Envelope<string, unknown>) => void;
  hello: Envelope<'hello', unknown>;
}
// prettier-ignore
export function openHostBridge(iframe: HTMLIFrameElement, opts: HostBridgeOptions): Bridge {
  const frame = iframe.contentWindow!;
  const { offlineNonce } = opts;
  const validate: Validator = (raw) => {
    const envelope = opts.validate(raw);
    if (offlineNonce && envelope?.t === 'hello' && envelope.id !== offlineHelloId('game', offlineNonce)) return null;
    return envelope;
  };
  const hello = offlineNonce ? { ...opts.hello, id: offlineHelloId('host', offlineNonce) } : opts.hello;
  return waitForHello(
    { ...opts, validate, localWindow: window, origin: opts.opaqueOrigin ? 'null' : opts.gameOrigin, source: frame },
    (_event, connect) => {
      const channel = new MessageChannel();
      frame.postMessage(JSON.stringify(hello), opts.opaqueOrigin ? '*' : opts.gameOrigin, [channel.port2]);
      connect(channel.port1);
    },
  );
}
