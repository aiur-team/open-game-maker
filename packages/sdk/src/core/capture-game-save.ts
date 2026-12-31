import { isSaveBytes } from '@ogm/contracts/browser';
import type { HostToGame } from '@ogm/contracts/bridge';
import type { GameInstance, SaveData } from '@ogm/contracts/game';
import { BridgeError } from '@ogm/iframe-bridge';

import type { SaveMachine } from '../saves/machine.js';
import type { SendEnvelope } from './host-api.js';

interface CaptureOptions<D, S> {
  envelope: Extract<HostToGame, { t: 'save.capture' }>;
  instance: GameInstance<D, S>;
  arenaActive: boolean;
  /** The run is a test, not the player's own. Asked again after a native save, which takes time. */
  isTest: () => boolean;
  nativeWorkPending: boolean;
  onClosing?(): void;
  serializeNative: <T>(work: () => Promise<T> | T) => Promise<T>;
  saveForHost: <T extends SaveData<unknown>>(save: T) => T;
  screenshot: () => string | undefined;
  autoSaveMachine: () => SaveMachine<S> | undefined;
  send: SendEnvelope;
}

export function captureGameSave<D, S>({
  envelope,
  instance,
  arenaActive,
  isTest,
  nativeWorkPending,
  onClosing,
  serializeNative,
  saveForHost,
  screenshot,
  autoSaveMachine,
  send,
}: CaptureOptions<D, S>): void {
  if (arenaActive) {
    send('error', { code: 'save_unavailable', message: 'close the arena before capturing a save' }, envelope.id);
    return;
  }
  const refuseTest = () => send('error', { code: 'save_unavailable', message: 'a test run is not saved' }, envelope.id);
  if (isTest()) return void refuseTest();
  const queuedCapture = instance.serializeAsync !== undefined || nativeWorkPending;
  if (!queuedCapture && instance.canSaveNow?.() === false) {
    send('error', { code: 'save_unavailable', message: 'the game cannot save at this moment' }, envelope.id);
    return;
  }
  const reply = (snapshot: SaveData<S>) => {
    if (isTest()) return void refuseTest();
    const { thumbnail: suppliedThumbnail, ...save } = saveForHost(structuredClone(snapshot));
    const thumbnail = isSaveBytes(save.data) ? undefined : (suppliedThumbnail ?? screenshot());
    const machine = autoSaveMachine();
    const autoReady = machine ? { autoSaveReady: true as const } : {};
    let captured = thumbnail ? { ...save, thumbnail } : save;
    try {
      send('save.captured', { save: captured, ...autoReady }, envelope.id);
    } catch (error) {
      if (!thumbnail || !(error instanceof BridgeError) || error.code !== 'too_large') throw error;
      captured = save;
      send('save.captured', { save: captured, ...autoReady }, envelope.id);
    }
    machine?.rememberSafe(captured);
  };
  if (queuedCapture) {
    void serializeNative(() => {
      if (instance.canSaveNow?.() === false) throw new Error('the game cannot save at this moment');
      if (envelope.payload.closing) onClosing?.();
      return instance.serializeAsync?.() ?? instance.serialize();
    })
      .then(reply)
      .catch((error: unknown) => {
        send('error', { code: 'save_unavailable', message: String(error) }, envelope.id);
      });
  } else reply(instance.serialize());
}
