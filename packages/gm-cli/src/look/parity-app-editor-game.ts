import { BoardPicture, type AppFixture } from './parity-app-logo.js';

type Page = Parameters<AppFixture['arrive']>[0];
export const timeout = { timeout: 10_000 };
export const BOARDS = '/docs/design/ux-canvas/project/assets';
const BUILD = 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ';

/** A game's own chat in which nobody has written yet. */
export const NO_TURNS = { messages: [], nextAfter: 0 };

/** One of the boards' files, or a path that starts with a slash, and where it lies on their page. */
type Picture = { file: string; css: string };
/** A game as the editor's boards show it, with the board's own words, numbers and pictures. By the width of the board. */
export type BoardGame = {
  id: string;
  manifest: { title: string };
  /** What the game shows: under all of the screen, also under the message bar. */
  pictures: Readonly<Record<number, Picture>>;
  /** Where a placed thing stands, in pixels, and its picture. On other boards it is out of view. */
  placed?: Readonly<Record<number, Picture & { at: readonly [x: number, y: number] }>>;
  /** The same thing while the game runs. */
  played?: Readonly<Record<number, Picture>>;
  /** What the build names in `ready.editor`; without it, what its flags say. */
  editor?: readonly string[];
  /** What the game itself writes over its picture. */
  over?: Readonly<Record<number, string>>;
  /** Its own top bar, which shows while edited where the host leaves room for it. */
  hud?: Readonly<Record<number, string>>;
  /** What it answers for a press on `placed`, which is then drawn over its ring. */
  picks?: object;
  /** Its texts, as it answers them. */
  lines?: readonly object[];
  /** The light of the scene that runs, as the game reports it. */
  hd2d?: object;
  /** The settings now, those of the version players have, and which of them differ. */
  design?: { doc: object; released: object; overrides: readonly string[] };
  /** The catalogue's assets that the game uses. */
  assets?: readonly { id: string }[];
  /** Pictures of the build, by their paths under `media/editor`. */
  media?: Readonly<Record<string, string>>;
  get?: Record<string, unknown>;
};

export const asset = (id: string, title: string, kind: string, previews: object) => ({
  ...{ id, title, kind, previews, pack: { id: 'pack', title: 'Example pack' }, license: 'CC0' },
  ...{ rights: { uses: ['in-game'], attribution: null }, aiGenerated: false, usedIn: [] },
});
export const pick = (name: string) => `t1:example-pack/${name}@1`;
export const items = (...labels: string[]) =>
  labels.map((label) => ({ id: label.toLowerCase().replaceAll(' ', '-'), label }));
export const options = (...labels: string[]) => labels.map((label) => ({ value: label.toLowerCase(), label }));
export const slider = (min: number, max: number, unit?: string, step?: number) => {
  return { kind: 'slider', min, max, unit, step };
};
export const control = (id: string, label: string, widget: object, value: unknown, help?: string) => ({
  ...{ id, label, scope: 'global', path: `/globals/${id}`, widget, default: value, help },
});

/** A game that says it is ready and shows the boards' picture of it: the editor over it is the design. */
const frame = ({
  manifest,
  pictures,
  placed = {},
  played = {},
  editor,
  lines = [],
  over = {},
  hud = {},
  picks,
  hd2d,
}: BoardGame) => `<!doctype html><meta charset="utf-8">
<title>Game</title>
<style>html{overflow:hidden}img{position:fixed}</style>
<script>
  const app = new URL(document.referrer).origin;
  let port, count = 0;
  const [picture, placed, played] = ${JSON.stringify([pictures, placed, played])}.map((boards) => boards[screen.width]);
  const show = (picture) =>
    picture && Object.assign(new Image(), { src: '/frame-bootstrap' + (picture.file[0] === '/' ? '' : '${BOARDS}/') + picture.file, style: picture.css });
  const [game, thing, running] = [picture, placed, played].map(show);
  for (const image of [thing, running]) if (image) image.hidden = true;
  const picks = ${JSON.stringify(picks ?? null)};
  let layout = [];
  const draw = (isPlaying) => {
    if (thing) thing.hidden = isPlaying || !layout.length;
    if (running) running.hidden = !isPlaying;
  };
  const place = placed
    ? { x: placed.at[0] / screen.width, y: placed.at[1] / screen.height }
    : { offscreen: true };
  /* On its floor, so behind the thing. The glow is this game's own, as on the boards. A picture has no depth to hide
     the back half behind the thing's body, so it shows the front half, as the boards draw it (#5174). */
  let rings = [];
  const drawRings = (list) => {
    for (const ring of rings) ring.remove();
    rings = list.map(({ at = place, width, height, line, color }) => {
      const ring = document.createElement('div');
      ring.style = 'position:fixed;box-sizing:border-box;border-radius:50%;border:' + line + 'px solid ' + color +
        ';box-shadow:0 0 18px color-mix(in srgb,' + color + ' 60%,transparent);width:' + width + 'px;height:' + height +
        'px;left:' + (at.x * innerWidth - width / 2) + 'px;top:' + (at.y * innerHeight - height / 2) +
        'px;clip-path:inset(50% -24px -24px -24px)';
      thing.before(ring);
      return ring;
    });
  };
  /* Shown in the room the host tells of, and nowhere without it, as the SDK does. */
  const hud = Object.assign(document.createElement('div'), { hidden: true });
  const placeHud = (room) => {
    hud.hidden = !room;
    if (room) hud.style = 'position:fixed;top:' + room.top + 'px;left:' + room.left + 'px';
  };
  const envelope = (t, payload, replyTo) => JSON.stringify({ v: 1, id: 'game-' + ++count, t, payload, replyTo });
  const send = (...message) => port.postMessage(envelope(...message));
  const answer = ({ t, id, payload }) => {
    if (t === 'viewport') placeHud(payload.hud);
    if (t === 'design.apply') send('design.applied', { rev: payload.rev, result: 'live' }, id);
    if (t === 'editor.project') send('editor.projected', { position: [payload.x, 0, payload.y] }, id);
    /* Without a thing to pick every press on it is on free ground. */
    if (t === 'editor.pick') send('editor.picked', { targets: picks ? [picks] : [] }, id);
    if (t === 'editor.lines') {
      const all = ${JSON.stringify(lines)};
      send('editor.linesFound', { lines: payload.ids ? all.filter(({ id }) => payload.ids.includes(id)) : all }, id);
    }
    if (t === 'editor.track') send('editor.screen', { things: payload.ids.map((id) => ({ id, ...place })) });
    if (t === 'editor.rings') {
      drawRings(payload.rings);
      if (picks) thing.hidden = !payload.rings.length;
      send('editor.ringsDrawn', { drawn: true }, id);
    }
    if (t === 'save.capture') send('save.captured', { save: { saveSchemaVersion: 1, data: {} } }, id);
    if (/^mode:(edit|play)$/.test(t)) {
      draw(t === 'mode:play');
      send('mode.changed', { mode: t.slice(5), ok: true }, id);
    }
    if (t === 'editor.arena') {
      layout = payload.layout ?? [];
      draw(payload.phase === 'play');
      if (/^(play|reset|close)$/.test(payload.phase))
        send('editor.arenaApplied', { phase: payload.phase, operationId: payload.operationId }, id);
    }
  };
  addEventListener('message', ({ data, ports }) => {
    if (port || !ports[0] || typeof data !== 'string') return;
    port = ports[0];
    port.onmessage = (event) => typeof event.data === 'string' && answer(JSON.parse(event.data));
    const [manifest, editor] = ${JSON.stringify([manifest, editor])};
    send('ready', { protocol: 1, manifest, marks: [], screenTracking: true, editor: editor ?? undefined }, JSON.parse(data).id);
    send('load.frame', {});
    const hd2d = ${JSON.stringify(hd2d ?? null)};
    if (hd2d) send('hd2d.scene', hd2d);
  });
  const hello = () => port || (parent.postMessage(envelope('hello', { protocol: 1 }), app), setTimeout(hello, 100));
  addEventListener('DOMContentLoaded', () => {
    document.body.append(...[game, thing, running].filter(Boolean));
    document.body.insertAdjacentHTML('beforeend', ${JSON.stringify(over)}[screen.width] ?? '');
    document.body.append(Object.assign(hud, { innerHTML: ${JSON.stringify(hud)}[screen.width] ?? '' }));
    hello();
  });
</script>`;

/** The boards' menu says that something in another game waits for an answer. */
const id = 'dec_0000000000000001';
export const waiting = {
  identity: {
    ...{ source: 'game', daemon: 'game', repo: 'example/game', ticket: '42', command_id: id },
    game_id: 'g_00000000-0000-4000-8000-000000000002',
  },
  command: {
    ...{ job_id: null, ticket: '42', title: 'Question', command_id: id, decision_id: id, version: 1 },
    ...{ question: 'Which one?', blocking: false, opened_at: '2026-11-20T12:00:00.000Z' },
    options: items('A', 'B'),
  },
  game_title: 'Another game',
};
const left = (id: string, usedPercent: number) => ({
  ...{ id, label: id, usedPercent, resetsAt: null, basis: 'measured', observedAt: null, stale: false },
});
const empty = { schemaVersion: 1, globals: {}, entities: {} };
const lease = { token: 1, expiresAt: '2099-01-01T00:00:00.000Z' };

/** The signed-in owner's editor over this game, with nothing in flight. */
export function gameEditor(game: BoardGame, arrive: AppFixture['arrive']): AppFixture {
  const { id, manifest, assets = [], media = {}, design } = game;
  const { doc, released, overrides } = design ?? { doc: empty, released: empty, overrides: [] };
  const own = `/api/v1/games/${id}`;
  const build = { rev: 4, buildId: BUILD };
  const pictures = `/api/v1/artifacts/media/d/${id}/${BUILD}/media/editor`;
  return {
    head: '.ogm-board.ev',
    frame: frame(game),
    post: {
      '/api/v1/voice/token': { token: 't', url: 'wss://voice.invalid', expires_at: '2099-01-01T00:00:00.000Z' },
      '/api/catalog/browser': ({ allowed }: { allowed?: { ids: string[] } }) => ({
        ...{ trail: [], categories: [], packs: {}, nextCursor: null, editorFilterApplied: true },
        assets: assets.filter(({ id }) => !allowed || allowed.ids.includes(id)),
      }),
      '/api/v1/artifacts/access': { allowed: true },
      '/api/v1/artifacts/frame-bindings': { binding: `fixture.${'a'.repeat(43)}`, renewInMs: 3_600_000 },
      [`${own}/play`]: { played: true },
      [`${own}/saves/lease`]: lease,
      [`${own}/branches/main/lease`]: lease,
      [`${own}/branches/main/lease/heartbeat`]: lease,
    },
    get: {
      '/api/v1/me/review-games': { games: [] },
      ...Object.fromEntries(assets.map((entry) => [`/api/catalog/assets/${encodeURIComponent(entry.id)}`, entry])),
      '/api/v1/jobs': { jobs: [] },
      '/api/v1/me/tasks': { tasks: [waiting], incomplete: false },
      '/api/v1/energy': {
        ...{ level: 'healthy', preference: 'balanced', windows: [], services: [] },
        sources: [left('claude:max', 38), left('fal', 60)],
      },
      [own]: { id, ownerId: 'u1', title: manifest.title, canEdit: true, visibility: 'private' },
      [`${own}/branches`]: { branches: [] },
      [`${own}/conversation/messages`]: NO_TURNS,
      [`${own}/published`]: { buildId: BUILD, releaseId: 'r1', version: '1.0.0' },
      [`${own}/assets/allowlist`]: { assets: assets.map(({ id }) => ({ id })) },
      [`${own}/assets/scope`]: { resolved: { packs: ['pack'], only: [], excluded: [] } },
      [`${own}/scene-access`]: { grant: 'g' },
      [`${own}/editor/saved/preset`]: { saved: [] },
      [`${own}/editor/saved/fight`]: { saved: [] },
      ...Object.fromEntries(
        Object.entries(media).map(([name, file]) => [`${pictures}/${name}`, new BoardPicture(`${BOARDS}/${file}`)]),
      ),
      [`${own}/workers`]: { workers: [] },
      [`${own}/editor/fallback`]: { mode: 'request', palette: { categories: [], items: [] } },
      [`${own}/editor/scenes`]: { scenes: [] },
      [`${own}/editor/library`]: { groups: [], packs: [], items: [] },
      [`${own}/builds/${BUILD}/design`]: { ...build, doc },
      [`${own}/branches/main/design`]: { ...build, doc },
      [`${own}/branches/main/editor/baseline`]: { ...build, doc: released, released: true, live: null, overrides },
      [`/api/v1/artifacts/bytes/${id}/${BUILD}/manifest.json`]: manifest,
      ...game.get,
    },
    streams: { [`${own}/branches/main/transactions`]: [] },
    async arrive(page) {
      /* The editor starts again once the app knows that this build is the released one (issue 5067). */
      await page.waitForLoadState('networkidle', timeout);
      await page.locator('.ogm-board.ev').getByRole('navigation', { name: 'Categories' }).waitFor(timeout);
      await arrive(page);
    },
  };
}

/** With nothing under the mouse and nothing in focus, as on a board. */
export async function rest(page: Page) {
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}
