import type { TextEntryOptions } from '@ogm/contracts';

type LoveKey = { code: string; key: string; keyCode: number };

/** Game-owned inputs for the pinned LÖVE 11.5 preset. */
export interface LoveConfigV1 {
  version: 1;
  sourceRevision: string;
  gameDir: string;
  identity: string;
  /** Stable save-format identity; change only when existing saves are incompatible. */
  saveCompatibility?: string;
  saveFiles: string[];
  /** The key each action presses; a stick action presses one of four keys, or two on a diagonal. */
  keys: Record<string, LoveKey | Record<'up' | 'down' | 'left' | 'right', LoveKey>>;
  textInput?: TextEntryOptions;
  canvasId: string;
  viewport: { width: number; height: number };
  mount: string;
  publicDir: string;
}

export const loveRuntimeRevision = 'c4f04e185033a7c9fbefa9be3bec88c41a90421b';
export const lovePointerMarker = 'data-ogm-love-host-pointer';
export const loveMessageEvent = 'ogm-love-message';
export const loveRuntimeHashes = {
  'love.js': '86a993add89e4b62af875995ad954f39a23725f3f48553a1618b520738b228a0',
  'love.wasm': '8e955d3ca1db20c2c3509313c0093cf81826fc391f509194f85562ac57c601fa',
} as const;
