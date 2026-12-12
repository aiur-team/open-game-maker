(() => {
  let sequence = 0;
  let port;
  const state = { nativeHidden: typeof ogm === 'undefined', offline: null, scores: [], menu: 0 };
  const envelope = (t, payload, replyTo) =>
    JSON.stringify({
      v: 1,
      t,
      id: `g-${++sequence}`,
      payload,
      ...(replyTo ? { replyTo } : {}),
    });
  const send = (type, payload, replyTo) => port.postMessage(envelope(type, payload, replyTo));
  globalThis.render_game_to_text = () => JSON.stringify({ state });
  window.addEventListener(
    'message',
    (event) => {
      port = event.ports[0];
      port.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.t === 'score.result') state.scores.push(message.payload);
        if (message.t === 'net.room.result') state.offline = message.payload;
        if (message.t === 'lifecycle.pause') state.menu += 1;
        if (message.t === 'lifecycle.resume' && !state.scores.length) {
          send('net.room.join', { requestId: 'offline-check', invite: 'fixture' });
          send('score.submit', { board: 'high', value: 27, requestId: 'a' });
          send('score.submit', { board: 'high', value: 31, requestId: 'b' });
          send('score.submit', { board: 'unpublished-board', value: 50, requestId: 'c' });
        }
        if (message.t === 'lifecycle.suspend') {
          send('save.write', { saveSchemaVersion: 1, data: { n: 4 }, reason: 'hidden' });
          send('lifecycle.suspend.ack', {}, message.id);
        }
      };
      const context = canvas.getContext('2d');
      context.fillStyle = '#193246';
      context.fillRect(0, 0, 320, 240);
      send('ready', {
        protocol: 1,
        marks: [],
        manifest: {
          id: 'mini-wire-fixture',
          title: 'Mini Wire Fixture',
          sdk: '*',
          inputs: { actions: {} },
          presentation: { orientation: 'landscape', fit: 'fixed', minLogical: { w: 320, h: 240 } },
          view: 'topdown',
          dimension: '2d',
          capabilities: [],
          palette: { categories: [], items: [] },
          tools: [],
          gizmos: {},
          saves: true,
        },
      });
    },
    { once: true },
  );
  window.parent.postMessage(envelope('hello', { protocol: 1 }), 'https://player.ogm.invalid');
})();
