import type { HostApi, TextEntryOptions } from '@ogm/contracts';
import {
  externalTextInputSchema,
  externalUrlRequestSchema,
  type ExternalTextInputRequest,
} from '@ogm/contracts/external-game';
import { loveMessageEvent } from './config.js';

/** Translate the pinned engine's Lua requests to the host bridge. */
export function listenLoveRequests(
  page: Window,
  host: HostApi['external'],
  options?: TextEntryOptions,
  receiveTextInput?: (request: ExternalTextInputRequest) => void,
): () => void {
  const receive = (event: Event) => {
    const detail: unknown = (event as CustomEvent<unknown>).detail;
    if (typeof detail !== 'string') return;
    if (detail.startsWith('ogm-url:')) {
      const result = externalUrlRequestSchema.safeParse({ url: detail.slice('ogm-url:'.length) });
      if (result.success) host?.openURL(result.data.url);
      return;
    }
    if (!detail.startsWith('ogm-text:')) return;
    const parts = detail.slice('ogm-text:'.length).split(',');
    if (parts.length !== 5 || (parts[0] !== '0' && parts[0] !== '1')) return;
    const [x, y, width, height] = parts.slice(1).map(Number);
    const result = externalTextInputSchema.safeParse({
      enabled: parts[0] === '1',
      rect: { x, y, width, height },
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
