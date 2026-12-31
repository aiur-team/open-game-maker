import type { GameFrame } from '@gm/host';

/** The game's render facts (`test.renderInfo`), or `undefined` when it cannot ask or no answer comes in time. */
export function frameRenderInfo(frame: { request?: GameFrame['request'] }, timeoutMs: number): Promise<unknown> {
  return new Promise((resolve) => {
    if (frame.request === undefined) return resolve(undefined);
    const timer = setTimeout(() => resolve(undefined), timeoutMs);
    void frame
      .request('test.renderInfo', {})
      .then((reply: unknown) => {
        clearTimeout(timer);
        resolve(reply);
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(undefined);
      });
  });
}
