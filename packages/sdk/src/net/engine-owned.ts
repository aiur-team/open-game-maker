import { createNetController as createController, type NetController, type NetControllerOptions } from './index.js';

/**
 * An imported engine that plays the match itself (`carriesMatch`) reads the room's messages, not this channel. Its player
 * also stays player 0 whatever his seat, or his keys would be another player's.
 */
export function createNetController(options: NetControllerOptions): NetController {
  const controller = createController(options);
  const { manifest } = options;
  if (!manifest.net || !manifest.capabilities.includes('external-game')) return controller;
  const mine = new Set(['net.room.result', 'net.room.detached']);
  return new Proxy(controller, {
    get(target, key) {
      if (key === 'stepLocally') return true;
      if (key === 'afterStep') return () => undefined;
      if (key === 'handleMessage')
        return (type: string, payload: unknown, from?: number) => {
          if (mine.has(type)) target.handleMessage(type, payload, from);
        };
      return Reflect.get(target, key, target);
    },
  });
}
