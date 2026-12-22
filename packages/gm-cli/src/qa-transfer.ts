type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type Context = Awaited<ReturnType<Browser['newContext']>>;
type PageRequest = Awaited<ReturnType<Awaited<ReturnType<Context['newPage']>>['waitForRequest']>>;

export type QaTransfer = {
  /** Response bytes that crossed the network, headers included; in Chromium, CDP's `encodedDataLength`. */
  bytes: number;
  /** Finished requests, and how many of them moved no body: a cache hit, a 304 or an empty answer. */
  requests: number;
  withoutBody: number;
  /** The state `openQaContext` reported for the kept HTTP cache. */
  cache: string;
};

/**
 * Count what a check downloads, every frame included (#3033). Requests that fail or are cancelled part way, and
 * WebSocket messages, are not counted. Call the result before closing the context.
 */
export function watchTransfer(context: Context, cache = 'off'): () => Promise<QaTransfer> {
  const total: QaTransfer = { bytes: 0, requests: 0, withoutBody: 0, cache };
  const pending = new Set<Promise<void>>();
  context.on('requestfinished', (request: PageRequest) => {
    const reading = request
      .sizes()
      .then(({ responseBodySize, responseHeadersSize }) => {
        total.requests += 1;
        // Playwright subtracts the headers from encodedDataLength, so a cache hit has a negative body size.
        total.bytes += Math.max(0, responseBodySize + responseHeadersSize);
        if (responseBodySize <= 0) total.withoutBody += 1;
      })
      .catch(() => undefined)
      .finally(() => pending.delete(reading));
    pending.add(reading);
  });
  return async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.all(pending),
      new Promise((resolve) => {
        timer = setTimeout(resolve, 5_000);
      }),
    ]);
    clearTimeout(timer);
    return { ...total };
  };
}

export const transferLine = ({ bytes, requests, withoutBody, cache }: QaTransfer) =>
  `network: ${bytes} bytes in ${requests} requests (${withoutBody} without a body); HTTP cache ${cache}`;
