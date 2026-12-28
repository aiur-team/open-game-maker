import { gameHelloSchema, gameToHostSchema, type Envelope } from '@ogm/contracts/bridge';
import { openHostBridge } from '@ogm/iframe-bridge';

import type { LooksGame } from './game.js';

declare global {
  interface Window {
    __host: { ready: boolean; answers: Envelope<string, unknown>[]; design(globals: object, patches: unknown[]): void };
    __looks: LooksGame;
  }
}

const frame = document.querySelector('iframe')!;
let rev = 0;
const bridge = openHostBridge(frame, {
  gameOrigin: location.origin,
  validate: (raw) => gameHelloSchema.safeParse(raw).data ?? gameToHostSchema.safeParse(raw).data ?? null,
  onMessage: (message) => {
    window.__host.answers.push(message);
    if (message.t === 'ready') window.__host.ready = true;
  },
  hello: {
    v: 1,
    id: 'hello',
    t: 'hello',
    payload: { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 },
  },
});
window.__host = {
  ready: false,
  answers: [],
  design(globals, patches) {
    rev += 1;
    bridge.send({
      v: 1,
      id: `design-${rev}`,
      t: 'design.apply',
      payload: { rev, doc: { globals, entities: {} }, patches },
    });
  },
};
frame.src = `./game.html${location.search}`;
