/** What the game has shown and heard so far, as probe.lua tells. */
export type Seen = {
  /** Everything that reached the game, in order: `press|return`, `release|space` (the host's key), `focus|false`. */
  heard: string[];
  /** The text on the last picture. */
  words: string[];
  /** Each text's middle on the page, in thousandths of it, the height of its line and half its width. */
  spots: number[][];
  /** The place of each score on the page: left, top, right, bottom, as parts of it. */
  scores: number[][];
  /** The minimap in the game's window: left, top, right, bottom. */
  minimap: number[];
  updates: number;
  screen: string;
  /** Every screen so far, in order. */
  screens: string[];
  x: number;
  y: number;
  bananas: number;
  timer: number;
  wins: string;
  /** The player's colour and the map, counted from 1. */
  color: number;
  map: number;
  /** How large the world is drawn, and the game's window. */
  zoom: number;
  window: number[];
  /** Pictures a second, milliseconds of work a picture, Lua's memory in kB, sounds playing. */
  speed: number[];
  /** What tests/online/probe.lua tells of an online match. */
  online: string[];
  /** Every picture of it since the test last emptied this. */
  trace: string[];
  problems: string[];
};

declare global {
  interface Window {
    seen(): Seen;
    trace(): string[];
    Love?: unknown;
  }
}

/** Runs in the host page and in the game's frame before their own scripts. The build stays as published. */
export function watch({ probe, identity }: { probe: string; identity: string }) {
  if (parent === window) return;
  const seen: Seen = {
    heard: [],
    words: [],
    spots: [],
    scores: [],
    minimap: [],
    updates: 0,
    screen: '',
    screens: [],
    x: 0,
    y: 0,
    bananas: 0,
    timer: 0,
    wins: '',
    color: 0,
    map: 0,
    zoom: 0,
    window: [],
    speed: [],
    online: [],
    trace: [],
    problems: [],
  };
  window.seen = () => ({ ...seen, trace: [] });
  window.trace = () => seen.trace.splice(0);
  // What the script that the games host puts into every game tells the page about input. The tests' server has none.
  Object.assign(window, { __ogmTouchObserverV1: true });
  const tell = (message: object) => parent.postMessage(message, '*');
  const pressed = ({ pointerType }: PointerEvent) =>
    tell(pointerType === 'touch' ? { type: 'ogm.frame.touch.v1' } : { type: 'ogm.frame.other.v1', mouse: true });
  addEventListener('pointerdown', pressed, { capture: true, passive: true });
  addEventListener('keydown', (event) => void (event.repeat || tell({ type: 'ogm.frame.other.v1' })), true);
  addEventListener('ogm-love-message', (event) => {
    const [, kind, rest = ''] = /^ogm-url:probe:([^|]*)\|?(.*)$/su.exec((event as CustomEvent<string>).detail) ?? [];
    if (!kind) return;
    if (kind === 'words') seen.words = rest.split('\n');
    else if (kind === 'spots') seen.spots = rest.split('\n').map((spot) => spot.split(' ').map(Number));
    else if (kind === 'minimap') seen.minimap = rest.split('|').map(Number);
    else if (kind === 'scores')
      seen.scores = (rest ? rest.split('|') : []).map((place) => place.split(' ').map(Number));
    else if (kind === 'online') {
      seen.online = rest.split('|');
      seen.trace.push(rest);
      if (seen.trace.length > 2000) seen.trace.shift();
    } else if (kind === 'problem') seen.problems.push(rest);
    else if (kind === 'speed') seen.speed = rest.split('|').map(Number);
    else if (kind === 'state') {
      const [updates, screen = '', x, y, bananas, timer, wins = '', color, map, zoom, ...size] = rest.split('|');
      const [now, atX, atY, has, left] = [updates, x, y, bananas, timer].map(Number) as [
        number,
        number,
        number,
        number,
        number,
      ];
      if (screen !== seen.screen) seen.screens.push(screen);
      Object.assign(seen, {
        updates: now,
        screen,
        x: atX,
        y: atY,
        bananas: has,
        timer: left,
        wins,
        color: Number(color),
        map: Number(map),
        zoom: Number(zoom),
        window: size.map(Number),
      });
    } else seen.heard.push(rest ? `${kind}|${rest}` : kind);
  });
  addEventListener('error', (event) => seen.problems.push(event.message));
  addEventListener('unhandledrejection', (event) => seen.problems.push(String(event.reason)));

  // The engine's own files start empty on every page, so the probe is written there before each start.
  type Engine = {
    preRun: (() => void)[];
    FS: { mkdirTree(path: string): void; writeFile(path: string, text: string): void };
  };
  Object.defineProperty(window, 'Love', {
    configurable: true,
    get: () => undefined,
    set: (start: (engine: Engine) => unknown) =>
      Object.defineProperty(window, 'Love', {
        configurable: true,
        writable: true,
        value: (engine: Engine) => {
          engine.preRun.push(() => {
            engine.FS.mkdirTree(`/home/web_user/love/${identity}`);
            engine.FS.writeFile(`/home/web_user/love/${identity}/port.lua`, probe);
          });
          return start(engine);
        },
      }),
  });
}
