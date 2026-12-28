import { createGameFrame, type GameFrame } from '@gm/host';
import { profileById } from '@gm/host/input-profile';
import type { GameManifest } from '@ogm/contracts/game';

interface BrowserHost {
  frame: GameFrame;
  ready: GameManifest[];
  relays: unknown[];
  errors: unknown[];
  loads: string[];
  system: string[];
  forge(): void;
}

declare global {
  interface Window {
    __host: BrowserHost;
  }
}

const ready: GameManifest[] = [];
const relays: unknown[] = [];
const errors: unknown[] = [];
const loads: string[] = [];
const system: string[] = [];
const query = new URLSearchParams(location.search);
const template = query.get('template');
const pointer = template === 'pointer';
const game =
  template === 'game-2d' || template === 'game-3d'
    ? {
        build: template === 'game-2d' ? ('published' as const) : ('test' as const),
        buildId: 'b1',
        gameId: template,
        mode: 'test' as const,
      }
    : {
        build: pointer ? (query.has('preview') ? ('test' as const) : ('published' as const)) : ('draft' as const),
        buildId: 'draft-1',
        gameId:
          template === 'menu'
            ? 'menu-game'
            : pointer
              ? 'pointer-game'
              : template === 'live-edit'
                ? 'live-edit'
                : 'fixture',
        mode: 'play' as const,
      };
/** Fixture options passed through to the menu game. */
function menuParams(): Record<string, string> {
  return Object.fromEntries(
    ['controls', 'hold', 'textEntry'].flatMap((key) => (query.has(key) ? [[key, query.get(key)!]] : [])),
  );
}

const params =
  template === 'menu'
    ? menuParams()
    : pointer
      ? Object.fromEntries(
          ['fit', 'nosuppress', 'scene', 'pc'].filter((key) => query.has(key)).map((key) => [key, query.get(key)!]),
        )
      : undefined;
const textEntry = params?.textEntry !== undefined;
let requestPointerPause: (() => void) | undefined;
const frame = createGameFrame({
  container: document.querySelector<HTMLElement>('#game')!,
  gamesOrigin: 'http://127.0.0.1:4174',
  gameId: game.gameId,
  buildId: game.buildId,
  ...(template === 'secure-draft' ? { draftGrant: 'draft-token' } : {}),
  ...(pointer && query.has('preview') ? { preview: true } : {}),
  build: game.build,
  mode: game.mode,
  playerIndex: 0,
  inputProfile: profileById(query.get('profile') ?? ''),
  onSystemButton: pointer ? undefined : (button) => system.push(button),
  capabilities: [],
  ...(params ? { params } : {}),
  ...(textEntry && query.get('tier') !== 'web' ? { tier: 'mini' as const } : {}),
  // Match the Mini's confirm button to the game's confirm action so the test detects leaked presses.
  inputMapping: textEntry
    ? { gamepad: { attack: 'east', charge: 'south' } }
    : template === 'menu'
      ? undefined
      : { touch: 'stick', gamepad: { move: 'leftStick', jump: 'south', use: 'west' } },
  role: () => 'owner',
  onReady: (manifest) => ready.push(manifest),
  onAudioRelay: (payload) => relays.push(payload),
  onError: (failure) => errors.push(failure),
  onLoad: (event) => loads.push(event.t),
  onPointerPauseRequest: pointer ? () => requestPointerPause?.() : undefined,
});

if (pointer) {
  let paused = false;
  const menu = document.querySelector<HTMLButtonElement>('#pointer-menu')!;
  const setPaused = (next: boolean) => {
    if (paused === next) return;
    paused = next;
    menu.setAttribute('aria-pressed', String(paused));
    frame.send(paused ? 'lifecycle.pause' : 'lifecycle.resume', {});
  };
  requestPointerPause = () => setPaused(true);
  menu.addEventListener('click', () => setPaused(!paused));
}

window.__host = {
  frame,
  ready,
  relays,
  errors,
  loads,
  system,
  forge: () => {
    const iframe = document.createElement('iframe');
    iframe.hidden = true;
    iframe.src = 'http://127.0.0.1:4174/forger.html';
    document.body.append(iframe);
  },
};
