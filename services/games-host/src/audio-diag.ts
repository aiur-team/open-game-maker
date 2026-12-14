/*
 * Audio diagnostic frames (2026-11-29): on Kevin's iPhone the app's own sounds play but every game is silent. The app's
 * /audio-debug page embeds these next to each other so one phone run shows which frame setup can make sound:
 * `sandboxed` gets the same CSP sandbox as a game's /d/ document (an opaque origin), `open` keeps this host's origin.
 * Static and game-free: no grant, no game data.
 */
export const AUDIO_DIAG_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{margin:0;font:13px system-ui;background:#1d1b26;color:#eee}button{width:100%;height:56px;font-size:17px}
pre{margin:4px;white-space:pre-wrap;word-break:break-all}</style></head>
<body><button id="b">Tap</button><pre id="o"></pre><script src="/diag/audio/frame.js"></script></body></html>
`;

export const AUDIO_DIAG_JS = `(() => {
  const kind = new URLSearchParams(location.search).get('kind') || 'webaudio';
  const out = document.getElementById('o');
  const button = document.getElementById('b');
  button.textContent = 'Tap (' + kind + ')';
  let ac = null;
  const say = (line) => { out.textContent += line + '\\n'; };
  const info = () => 'origin=' + location.origin + ' ctx=' + (ac ? ac.state : '-') + ' session=' +
    (navigator.audioSession ? navigator.audioSession.type : 'n/a') + ' active=' +
    (navigator.userActivation ? navigator.userActivation.isActive : 'n/a');
  const wav = () => {
    const rate = 22050, n = Math.floor(rate * 0.4), buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.sin(2 * Math.PI * 660 * i / rate) * 12000, true);
    return new Blob([buf], { type: 'audio/wav' });
  };
  button.addEventListener('click', async () => {
    try {
      if (navigator.audioSession) {
        try { navigator.audioSession.type = 'playback'; } catch (e) { say('session: ' + e); }
      }
      if (kind === 'relay') {
        parent.postMessage({ ogmAudioDiag: 'beep' }, '*');
        say('asked the app to play');
      } else if (kind === 'element') {
        await new Audio(URL.createObjectURL(wav())).play();
        say('audio element playing');
      } else {
        if (!ac) {
          ac = new (window.AudioContext || window.webkitAudioContext)();
          ac.addEventListener('statechange', () => say('state -> ' + ac.state + ' at ' + (performance.now() / 1000).toFixed(1) + 's'));
        }
        const resumed = ac.resume();
        const osc = ac.createOscillator(), gain = ac.createGain();
        gain.gain.value = 0.2; osc.frequency.value = 440;
        osc.connect(gain).connect(ac.destination);
        osc.start(); osc.stop(ac.currentTime + 0.4);
        await resumed;
      }
    } catch (e) { say('error: ' + e); }
    say(info());
  });
  say(info());
})();
`;
