import type { HostApi, TextEntryOptions } from '@ogm/contracts';
import {
  externalTextInputSchema,
  externalUrlRequestSchema,
  type ExternalTextInputRequest,
} from '@ogm/contracts/external-game';
import { loveMessageEvent } from './config.js';

/**
 * What a field takes. A game with several fields tells them apart by where it draws them; one that gets no answer stays
 * the game's own.
 */
export type LoveTextInput =
  TextEntryOptions | ((rect: ExternalTextInputRequest['rect']) => TextEntryOptions | undefined);

/** Translate the pinned engine's Lua requests to the host bridge. */
export function listenLoveRequests(
  page: Window,
  host: HostApi['external'],
  textInput?: LoveTextInput,
  receiveTextInput?: (request: ExternalTextInputRequest) => void,
  showControls?: (name: string) => void,
  online?: (request: string) => void,
  setInPlay?: (inPlay: boolean) => void,
): () => void {
  const receive = (event: Event) => {
    const detail: unknown = (event as CustomEvent<unknown>).detail;
    if (typeof detail !== 'string') return;
    if (detail.startsWith('ogm-url:')) {
      const result = externalUrlRequestSchema.safeParse({ url: detail.slice('ogm-url:'.length) });
      if (result.success) host?.openURL(result.data.url);
      return;
    }
    if (detail.startsWith('ogm-controls:')) return showControls?.(detail.slice('ogm-controls:'.length));
    if (detail === 'ogm-in-play:true' || detail === 'ogm-in-play:false') return setInPlay?.(detail.endsWith('true'));
    if (detail.startsWith('ogm-online:')) return online?.(detail.slice('ogm-online:'.length));
    if (!detail.startsWith('ogm-text:')) return;
    const parts = detail.slice('ogm-text:'.length).split(',');
    if (parts.length !== 5 || (parts[0] !== '0' && parts[0] !== '1')) return;
    const [x, y, width, height] = parts.slice(1).map(Number);
    const rect = { x: x!, y: y!, width: width!, height: height! };
    const options = typeof textInput === 'function' ? textInput(rect) : textInput;
    const result = externalTextInputSchema.safeParse({
      enabled: parts[0] === '1',
      rect,
      ...(options ? { options } : {}),
    });
    if (result.success) {
      host?.textInput(result.data);
      receiveTextInput?.(result.data);
    }
  };
  page.addEventListener(loveMessageEvent, receive);
  return () => page.removeEventListener(loveMessageEvent, receive);
}
