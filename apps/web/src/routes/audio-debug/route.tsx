import { useEffect, useState } from 'react';

import type { ScreenRoute } from '../../app/screen';
import { ctx, sfxBus, unlock } from '../../lib/sound/context';

/*
 * 2026-11-29: on Kevin's iPhone the app's sounds play but every game (a CSP-sandboxed frame on the games host) is silent,
 * and headless WebKit cannot show why. Each numbered panel tries one way to make a beep; which ones he hears picks the
 * fix. 1 is the app itself, 2-3 are frames set up like a game, 4 keeps the games host's origin, 5 is an opaque frame on
 * this site, 6 is a game-like frame asking the app to play for it.
 */
const GAMES_ORIGIN = import.meta.env.VITE_GAMES_ORIGIN ?? 'http://127.0.0.1:10000';
const GAME_SANDBOX = 'allow-scripts allow-same-origin allow-pointer-lock';
const ALLOW = 'autoplay *; fullscreen *; gamepad *';

function beep(): void {
  unlock();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  gain.gain.value = 0.3;
  osc.frequency.value = 520;
  osc.connect(gain).connect(sfxBus);
  osc.start();
  osc.stop(ctx.currentTime + 0.4);
}

const SRCDOC = `<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0;font:13px system-ui">
<button id="b" style="width:100%;height:56px;font-size:17px">Tap (opaque, this site)</button><pre id="o"></pre><script>
let ac=null;const o=document.getElementById('o');
const info=()=>'ctx='+(ac?ac.state:'-')+' session='+(navigator.audioSession?navigator.audioSession.type:'n/a');
document.getElementById('b').addEventListener('click',async()=>{try{
if(navigator.audioSession){try{navigator.audioSession.type='playback'}catch(e){o.textContent+='session: '+e+'\\n'}}
if(!ac){ac=new (window.AudioContext||window.webkitAudioContext)();ac.addEventListener('statechange',()=>{o.textContent+='state -> '+ac.state+'\\n'});}const r=ac.resume();
const s=ac.createOscillator(),g=ac.createGain();g.gain.value=0.2;s.frequency.value=440;s.connect(g).connect(ac.destination);
s.start();s.stop(ac.currentTime+0.4);await r;}catch(e){o.textContent+='error: '+e+'\\n'}o.textContent+=info()+'\\n';});
o.textContent=info()+'\\n';
</script>`;

const FRAMES: Array<{ n: number; label: string; src?: string; srcDoc?: string; sandbox: string }> = [
  {
    n: 2,
    label: 'game frame, Web Audio',
    src: `${GAMES_ORIGIN}/diag/audio/sandboxed.html?kind=webaudio`,
    sandbox: GAME_SANDBOX,
  },
  {
    n: 3,
    label: 'game frame, audio element',
    src: `${GAMES_ORIGIN}/diag/audio/sandboxed.html?kind=element`,
    sandbox: GAME_SANDBOX,
  },
  {
    n: 4,
    label: 'games host, own origin',
    src: `${GAMES_ORIGIN}/diag/audio/open.html?kind=webaudio`,
    sandbox: GAME_SANDBOX,
  },
  { n: 5, label: 'opaque frame, this site', srcDoc: SRCDOC, sandbox: 'allow-scripts' },
  {
    n: 6,
    label: 'game frame asks the app',
    src: `${GAMES_ORIGIN}/diag/audio/sandboxed.html?kind=relay`,
    sandbox: GAME_SANDBOX,
  },
];

export function AudioDebug() {
  const [appState, setAppState] = useState(ctx.state);
  const [relayed, setRelayed] = useState(0);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== GAMES_ORIGIN && event.origin !== 'null') return;
      if ((event.data as { ogmAudioDiag?: unknown } | null)?.ogmAudioDiag !== 'beep') return;
      beep();
      setRelayed((count) => count + 1);
      setAppState(ctx.state);
    };
    window.addEventListener('message', onMessage);
    const timer = setInterval(() => setAppState(ctx.state), 500);
    return () => {
      window.removeEventListener('message', onMessage);
      clearInterval(timer);
    };
  }, []);
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession?.type ?? 'n/a';
  return (
    <main
      style={{
        padding: 12,
        display: 'grid',
        gap: 10,
        color: 'var(--text)',
        background: 'var(--surface-page)',
        minHeight: '100dvh',
      }}
    >
      <section>
        <strong>1 app</strong>
        <button
          type="button"
          style={{ width: '100%', height: 56, fontSize: 17 }}
          onClick={() => {
            beep();
            setAppState(ctx.state);
          }}
        >
          Tap (app)
        </button>
        <div>
          ctx={appState} session={session} relayed={relayed} ua=
          {navigator.userAgent.replace(/^.*?\(/u, '(').slice(0, 90)}
        </div>
      </section>
      {FRAMES.map((frame) => (
        <section key={frame.n}>
          <strong>
            {frame.n} {frame.label}
          </strong>
          <iframe
            title={`${frame.n} ${frame.label}`}
            style={{ display: 'block', width: '100%', height: 130, border: 0 }}
            allow={ALLOW}
            sandbox={frame.sandbox}
            {...(frame.src ? { src: frame.src } : { srcDoc: frame.srcDoc })}
          />
        </section>
      ))}
    </main>
  );
}

export const route: ScreenRoute = {
  path: '/audio-debug',
  element: <AudioDebug />,
  chrome: 'bare',
  auth: 'none',
};
