const ready = /send\(\s*'ready',/;
const firstFrame = "send('load.frame', {});";

export function loadedBridgeFixture(script: string): string {
  if (!ready.test(script)) throw new Error('bridge fixture ready message changed');
  if (!script.includes(firstFrame)) throw new Error('bridge fixture first frame message changed');
  return script.replace(
    firstFrame,
    `${firstFrame} send('load.done', { ms: 0, fetchedBytes: 0, cachedBytes: 0, fetchedFiles: 0, cachedFiles: 0, persisted: null });`,
  );
}
