/**
 * `gm run`'s host frame: the play screen's chrome around a local build, mounted through `@gm/host` as the app mounts a
 * game, so the touch overlay, viewport tracking and bridge are the app's own. The styles are the app's own stylesheets,
 * bundled in at build time; the markup copies `PlatformHud`'s Pause and the studio menu button from
 * apps/web, so keep it in step with them.
 */
import { createGameFrame } from '@gm/host';
import type { ActionFrame, GmTestHooks } from '@ogm/contracts';
import { tierSchema } from '@ogm/contracts/assets';

import { capturePointerResume } from './pointer-pause.js';
import { shimConformanceShell } from './shim-conformance.js';

import '../../../apps/web/src/tokens.css';
import '../../../apps/web/src/glass-tokens.css';
import '../../../apps/web/public/glass-pointer-tokens.css';
import '../../../apps/web/src/components/glass/glass.css';
import '../../../apps/web/src/app/chrome.css';
import '../../../apps/web/src/routes/game/game.css';
import '../../../apps/web/src/routes/game/game-prototype.css';

const query = new URLSearchParams(location.search);
/* The local build's URL: its origin stands in for the games origin and its query goes on to the game. */
const games = new URL(query.get('games')!);
const build = query.get('published') === '1' ? 'published' : 'test';
const tier = tierSchema.safeParse(query.get('tier')).data ?? 'mobile';
const replayEnabled = games.searchParams.get('replay') === '1';
const conformance = query.get('shimConformance') === '1' ? shimConformanceShell() : undefined;

type ReplayFrameBridge = {
  advanceTime(ms: number): Promise<unknown>;
  inject(frame: ActionFrame): Promise<unknown>;
  renderAt(ms: number): Promise<unknown>;
  restore(state: unknown, tick?: number): Promise<unknown>;
  setSeed(seed: number, state?: { seed: number; state: number }): Promise<unknown>;
  text(): Promise<ReturnType<GmTestHooks['renderGameToText']>>;
};

const back = document.querySelector<HTMLButtonElement>('.studio-back-button')!;
const menu = document.querySelector<HTMLButtonElement>('.studio-menu-control > .studio-menu-button')!;
let backEnabled = false;
let firstFrame = false;
let pointerPaused = false;
let releasePointerCapture: (() => void) | undefined;
const updateBack = () => {
  back.hidden = !firstFrame || !backEnabled;
};
const frame = createGameFrame({
  container: document.querySelector<HTMLElement>('#game')!,
  gamesOrigin: games.origin,
  gameId: 'local',
  buildId: 'local',
  build,
  params: { ...Object.fromEntries(games.searchParams), capture: '1', tier },
  ...(tier === 'mini' ? { tier } : {}),
  mode: 'play',
  playerIndex: 0,
  capabilities: ['host.back', ...(conformance ? ['host.pause', 'host.menuResume'] : [])],
  ...(conformance ? { startupHold: true, inputMapping: { gamepad: { a: 'south', start: 'start' } } } : {}),
  role: () => 'owner',
  onPointerPauseRequest: () => {
    if (pointerPaused) return;
    if (conformance && !conformance.requestPause()) return;
    pointerPaused = true;
    menu.setAttribute('aria-label', 'Resume game');
    if (!conformance) {
      frame.gamepads.setMode('edit');
      frame.send('lifecycle.pause', {});
    }
    releasePointerCapture = capturePointerResume(frame, resumePointer);
  },
  onReady: (_manifest, _marks, startupHold) => {
    conformance?.ready(startupHold === true);
    Reflect.set(window, '__gmBootReady', true);
    if (!replayEnabled) return;
    const request = frame.request.bind(frame);
    const replay: ReplayFrameBridge = {
      advanceTime: (ms) => request('test.advanceTime', { ms }),
      inject: (action) => request('test.inject', action),
      renderAt: (ms) => request('test.renderAt', { ms }),
      restore: (state, tick) => request('test.restore', { save: { saveSchemaVersion: 1, data: state }, tick }),
      setSeed: (seed, state) => request('test.setSeed', { seed, ...(state ? { state } : {}) }),
      text: () => request('test.renderGameToText', {}) as Promise<ReturnType<GmTestHooks['renderGameToText']>>,
    };
    Reflect.set(window, '__ogmReplayFrame', replay);
  },
  onLoad: (event) => {
    conformance?.load(event);
    if (event.t === 'load.frame') {
      firstFrame = true;
      updateBack();
    }
  },
  onError: () => {
    firstFrame = false;
    updateBack();
  },
});

conformance?.attach(frame, clearPointerPause);

function clearPointerPause() {
  if (!pointerPaused) return;
  pointerPaused = false;
  menu.setAttribute('aria-label', 'Menu');
  releasePointerCapture?.();
  releasePointerCapture = undefined;
}

const resumePointer = () => {
  if (!pointerPaused) return;
  if (conformance) return conformance.resumePointer();
  clearPointerPause();
  frame.gamepads.setMode('play');
  frame.send('lifecycle.resume', {});
  frame.send('navigation.menuResume', {});
};
menu.addEventListener('click', () => {
  if (pointerPaused) resumePointer();
  else frame.overlay.requestPointerPause();
});
window.addEventListener('keydown', (event) => {
  if (event.code === 'Escape' && !event.repeat) resumePointer();
});

frame.on('host.back', (state) => {
  backEnabled = state.enabled;
  updateBack();
  back.setAttribute('aria-label', state.label ?? 'Back');
});
back.addEventListener('click', () => frame.send('navigation.back', {}));
frame.on('host.root', () => location.reload());
