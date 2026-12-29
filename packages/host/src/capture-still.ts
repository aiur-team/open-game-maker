import {
  gameToHostSchema,
  hostToGameSchema,
  type Envelope,
  type GameToHost,
  type ReportStillOffset,
} from '@ogm/contracts/bridge';
import { OWNED_DATA_PLAY, REPORT_PICTURE } from '@ogm/contracts/owned-data';
import type { Bridge } from '@ogm/iframe-bridge';

type Still = { image: string; fallback?: boolean };
type Ready = Extract<GameToHost, { t: 'ready' }>['payload'];

/**
 * Every game gets OWNED_DATA_PLAY for now (#4335): built SDKs read it as "capture no frames", whose report ring grows a
 * WebKit page by a Worker every 5 s. The host's own private-play rules still follow `ownedData`.
 */
export function captureCapabilities(capabilities: readonly string[], ownedData = false): string[] {
  return [...new Set([...capabilities, OWNED_DATA_PLAY, ...(ownedData ? [] : [REPORT_PICTURE])])];
}

/** Ask the game for one report picture. `onMissing` hears why there is none, for the report's log. */
export async function requestStill(
  game: { transport: Pick<Bridge, 'request'>; ready: Ready | undefined; nextId(): string },
  offsetMs: ReportStillOffset,
  onMissing?: (reason: string) => void,
): Promise<Still | undefined> {
  const missing = (reason: string) => (onMissing?.(reason), undefined);
  if (!game.ready) return missing('game not ready');
  if (offsetMs > (game.ready.reportStillMaxMs ?? 10_000)) return missing('not kept by this build');
  const request = hostToGameSchema.parse({ v: 1, id: game.nextId(), t: 'capture.still', payload: { offsetMs } });
  try {
    const timeout = game.ready.reportCaptureAsync === true ? 55_000 : 500;
    const reply = await game.transport.request<Envelope<string, unknown>>(request, timeout);
    const result = gameToHostSchema.safeParse(reply);
    if (!result.success || result.data.t !== 'capture.frame') return missing('unreadable reply');
    const { image, fallback } = result.data.payload;
    return image ? { image, ...(fallback ? { fallback: true } : {}) } : missing('none from the game');
  } catch {
    return missing('no reply');
  }
}
