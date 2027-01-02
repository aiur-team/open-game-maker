type Socket = {
  url(): string;
  on(event: 'framereceived', listener: (frame: { payload: string | Buffer }) => void): unknown;
};
type Page = { on(event: 'websocket', listener: (socket: Socket) => void): unknown };

/**
 * Collects what each voice socket of the page receives: `liveSockets` is the caller's. `stepSockets` has those the
 * running step opened; the check empties it between steps, so that an error counts for the step it belongs to and never
 * for the next one (#4987).
 */
export function watchVoiceSockets(page: Page, liveSockets: string[][]) {
  const dictationSockets: string[][] = [];
  const stepSockets: string[][] = [];
  page.on('websocket', (socket) => {
    if (!socket.url().includes('/ws/voice')) return;
    const frames: string[] = [];
    const sockets = new URL(socket.url()).searchParams.get('mode') === 'dictate' ? dictationSockets : liveSockets;
    sockets.push(frames);
    stepSockets.push(frames);
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload === 'string') frames.push(payload);
    });
  });
  return { dictationSockets, stepSockets };
}
