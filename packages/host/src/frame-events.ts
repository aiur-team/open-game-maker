import type { GameToHost } from '@ogm/contracts/bridge';

import type { HostBridge } from './bridge.js';
import type { GameFrameOptions } from './frame.js';
import type { HapticsController } from './haptics.js';

type OpenURL = Extract<GameToHost, { t: 'host.external.openURL' }>['payload'];
type TextInput = Extract<GameToHost, { t: 'host.external.textInput' }>['payload'];
export type ExternalRequest = ({ type: 'openURL' } & OpenURL) | ({ type: 'textInput' } & TextInput);

export function wireFrameEvents(
  bridge: HostBridge,
  haptics: HapticsController,
  options: Pick<GameFrameOptions, 'onSaveWrite' | 'onExternalRequest'>,
): void {
  bridge.on('haptics.pulse', ({ pattern }) => haptics.pulse(pattern));
  bridge.on('save.write', (payload) => options.onSaveWrite?.(payload));
  bridge.on('host.external.openURL', (request) => options.onExternalRequest?.({ type: 'openURL', ...request }));
  bridge.on('host.external.textInput', (request) => options.onExternalRequest?.({ type: 'textInput', ...request }));
}
