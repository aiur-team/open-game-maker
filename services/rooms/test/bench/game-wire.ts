import type { Envelope } from '@ogm/contracts';

/** The wire between a page and its game. A test file mocks `@ogm/iframe-bridge` with this module. */
export type Wire = {
  onMessage(message: Envelope<string, unknown>): void;
  send(message: Envelope<string, unknown>): void;
};
let next: Wire | undefined;

/** The next game that starts is at the other end of this wire. */
export function useWire(wire: Wire): void {
  next = wire;
}

export function openGameBridge(options: Pick<Wire, 'onMessage'>) {
  const wire = next!;
  wire.onMessage = options.onMessage;
  const stats = () => ({ dropped: { tooLarge: 0, rateLimited: 0, invalid: 0 }, sent: 0, received: 0 });
  return { ready: Promise.resolve(), send: (message: never) => wire.send(message), close: () => undefined, stats };
}
