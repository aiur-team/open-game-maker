/*
 * Each load of the game document gets a fresh port and graph; the previous game's sound stops with it. A reconnect adds
 * a port and closes nothing (#4325): the frame takes only the first one that reaches its script and never says which,
 * so every port stays open until the frame speaks on one, and that one then closes the rest.
 */

export function createSessions(
  iframe: HTMLIFrameElement,
  mirror: (port: MessagePort, onFrame: () => void) => () => void,
) {
  const sessions = new Set<() => void>();
  const closeAllBut = (kept?: () => void) => {
    for (const close of sessions) {
      if (close === kept) continue;
      sessions.delete(close);
      close();
    }
  };
  return {
    closeAll: () => closeAllBut(),
    add() {
      const channel = new MessageChannel();
      const close: () => void = mirror(channel.port1, () => closeAllBut(close));
      sessions.add(close);
      iframe.contentWindow?.postMessage({ ogmAudioOutput: 'host' }, '*', [channel.port2]);
    },
  };
}
