import type { Envelope } from '@ogm/contracts/bridge';
import { BridgeError } from './errors.js';
import { offlineHelloId } from './offline.js';
import { waitForHello } from './port.js';
import type { Bridge, Validator } from './types.js';
export interface GameBridgeOptions {
  hostOrigin: string;
  offlineNonce?: string;
  validate: Validator;
  onMessage: (env: Envelope<string, unknown>) => void;
  helloPayload: unknown;
  allowLargeScene?: boolean;
}
let nextHelloId = 0;
// prettier-ignore
export function openGameBridge(opts: GameBridgeOptions): Bridge {
  const gameWindow = window;
  const { offlineNonce } = opts;
  const hello: Envelope<'hello', unknown> = {
    v: 1, id: offlineNonce ? offlineHelloId('game', offlineNonce) : `g-${++nextHelloId}`,
    t: 'hello', payload: opts.helloPayload,
  };
  const timer: { id?: number } = {};
  const cleanup = () => { if (timer.id !== undefined) gameWindow.clearInterval(timer.id); };
  const validate: Validator = (raw) => {
    const envelope = opts.validate(raw);
    if (offlineNonce && envelope?.t === 'hello' && envelope.id !== offlineHelloId('host', offlineNonce)) return null;
    return envelope;
  };
  const shell = waitForHello(
    { ...opts, validate, localWindow: gameWindow, origin: opts.hostOrigin, cleanup,
      ...(offlineNonce ? { source: gameWindow.parent } : {}) },
    (event, connect) => { if (event.ports[0]) connect(event.ports[0]); },
  );
  let attempts = 0;
  const postHello = () => {
    if (attempts === 20) return shell.fail(new BridgeError('timeout'));
    attempts += 1;
    const targetOrigin = offlineNonce && opts.hostOrigin === 'null' ? '*' : opts.hostOrigin;
    gameWindow.parent.postMessage(JSON.stringify(hello), targetOrigin);
  };
  timer.id = gameWindow.setInterval(postHello, 250);
  postHello();
  return shell;
}
