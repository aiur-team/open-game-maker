import type { Envelope, HostToGame } from '@ogm/contracts/bridge';
import type { SceneOpening } from '@ogm/contracts/browser';
import { BridgeError } from '@ogm/iframe-bridge';
import type { ReadyPayload, Role } from './bridge.js';
import { canApply } from './bridge-inbound.js';

export type LiveEditBridgeOptions = {
  ready: () => ReadyPayload | undefined;
  role: () => Role;
  ownedData?: boolean;
  nextId: () => string;
  request: (message: HostToGame) => Promise<Envelope<string, unknown>>;
  loadScene: (opening: SceneOpening) => Promise<string | undefined>;
  fatal: (code: string, message: string) => void;
};

export function createLiveEditTransport(options: LiveEditBridgeOptions) {
  const requireAccess = () => {
    const ready = options.ready();
    if (!ready) throw new BridgeError('not_ready');
    if (options.ownedData || !canApply(options.role())) throw new Error('forbidden');
    if (!ready.manifest.capabilities.includes('live-edit')) throw new Error('live edit is unavailable');
  };
  const request = async (message: HostToGame) => {
    try {
      return await options.request(message);
    } catch (error) {
      if (!(error instanceof BridgeError && error.code === 'too_large'))
        options.fatal('live_edit_unconfirmed', 'The running game could not confirm a live edit');
      throw error;
    }
  };
  const unconfirmed = (message: string): never => {
    options.fatal('live_edit_unconfirmed', message);
    throw new Error(message);
  };
  return { requireAccess, request, unconfirmed };
}
