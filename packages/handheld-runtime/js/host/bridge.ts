import type { HostToGame } from '@ogm/contracts/bridge';
import { BRIDGE_MAX_BYTES, SDK_PROTOCOL } from '@ogm/contracts/bridge-limits';

import { attachPort } from '../../../iframe-bridge/src/port.js';
import type { Bridge } from '../../../iframe-bridge/src/types.js';
import type { MiniRealm } from './realm.js';
import {
  ignoreNativeNetworkMessage,
  nativeIncomingKinds,
  validateNativeHello,
  validateNativeMessage,
  type NativeIncoming,
} from './validate.js';

export const MINI_CAPABILITIES = [
  'host.pause',
  'host.menuResume',
  'host.back',
  'host.scores',
  'lifecycle.suspend',
  'events',
] as const;

type Outgoing = HostToGame['t'];
type Payload<T extends Outgoing> = Extract<HostToGame, { t: T }>['payload'];

export function createPlayerBridge(options: {
  realm: MiniRealm;
  build: 'published' | 'test';
  now: () => number;
  onMessage: (message: NativeIncoming) => void;
}) {
  let port: Bridge | undefined;
  let sequence = 0;

  return {
    post(data: unknown, origin: string): void {
      if (
        port ||
        typeof data !== 'string' ||
        data.length > BRIDGE_MAX_BYTES ||
        !/^https?:\/\/[^\s/?#@\\]+$/i.test(origin)
      )
        return;
      let raw: unknown;
      try {
        raw = JSON.parse(data) as unknown;
      } catch {
        return;
      }
      if (!validateNativeHello(raw)) return;
      const { port1, port2 } = options.realm.channel();
      port = attachPort(port1 as unknown as MessagePort, {
        validate: (value) => validateNativeMessage(value) ?? ignoreNativeNetworkMessage(value),
        onMessage: (message) => {
          if (nativeIncomingKinds.includes(message.t)) options.onMessage(message as NativeIncoming);
        },
        now: options.now,
      });
      options.realm.hello(
        JSON.stringify({
          v: 1,
          id: `h-${++sequence}`,
          t: 'hello',
          payload: {
            protocol: SDK_PROTOCOL,
            capabilities: MINI_CAPABILITIES,
            build: options.build,
            mode: 'play',
            playerIndex: 0,
            startupHold: true,
            tier: 'mini',
          },
        }),
        origin,
        port2,
      );
    },
    send<T extends Outgoing>(type: T, payload: Payload<T>, replyTo?: string): string | undefined {
      if (!port) return undefined;
      const id = `h-${++sequence}`;
      port.send({ v: 1, id, t: type, payload, ...(replyTo === undefined ? {} : { replyTo }) });
      return id;
    },
    close(): void {
      port?.close();
      port = undefined;
    },
    stats: () => port?.stats(),
  };
}

export type PlayerBridge = ReturnType<typeof createPlayerBridge>;
