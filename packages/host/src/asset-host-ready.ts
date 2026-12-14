/** Point prepared media back at its address and return the decodes that readiness waits for. */
export function restoreMedia(
  resources: readonly { element: Element; attribute: string; src: string; kind: string }[],
): Promise<void>[] {
  const eagerImages: Promise<void>[] = [];
  for (const resource of resources) {
    resource.element.setAttribute(resource.attribute, resource.src);
    if (
      resource.kind === 'image' &&
      resource.element instanceof HTMLImageElement &&
      resource.element.getAttribute('loading')?.toLowerCase() !== 'lazy'
    )
      eagerImages.push(resource.element.decode().catch(() => undefined));
  }
  return eagerImages;
}

/** Hold module execution until the parent app has seen the classic scripts run. */
export async function waitForHostAfterClassics(appOrigin: string): Promise<void> {
  const origin = new URL(appOrigin);
  if (!['http:', 'https:'].includes(origin.protocol) || origin.origin !== appOrigin)
    throw new TypeError('invalid app origin');
  const challenge = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener('message', receive);
    };
    const receive = (event: MessageEvent) => {
      if (
        !event.isTrusted ||
        event.source !== window.parent ||
        event.origin !== appOrigin ||
        event.data?.type !== 'ogm.asset.classics-ack' ||
        event.data?.challenge !== challenge
      )
        return;
      cleanup();
      resolve();
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('host did not acknowledge frame readiness'));
    }, 10_000);
    window.addEventListener('message', receive);
    try {
      window.parent.postMessage({ type: 'ogm.asset.classics-ready', challenge }, appOrigin);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}
