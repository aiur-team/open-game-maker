import { JSDOM } from 'jsdom';

/** Link two browser windows while retaining each side's origin and MessagePort transfer. */
export function bridgeWindows() {
  const hostDom = new JSDOM('', { url: 'https://app.test' });
  const gameDom = new JSDOM('', { url: 'https://games.test' });
  const hostWindow = hostDom.window;
  const gameWindow = gameDom.window;
  Object.defineProperty(gameWindow, 'parent', { value: hostWindow });
  hostWindow.postMessage = ((data: unknown) => {
    hostWindow.dispatchEvent(
      new hostWindow.MessageEvent('message', {
        data,
        origin: 'https://games.test',
        source: gameWindow as unknown as Window,
      }),
    );
  }) as typeof hostWindow.postMessage;
  gameWindow.postMessage = ((data: unknown, _origin: string, transfer?: Transferable[]) => {
    gameWindow.dispatchEvent(
      new gameWindow.MessageEvent('message', {
        data,
        origin: 'https://app.test',
        source: hostWindow as unknown as Window,
        ports: transfer as MessagePort[],
      }),
    );
  }) as typeof gameWindow.postMessage;
  return { hostDom, gameDom, hostWindow, gameWindow };
}
