import type { GameMessage } from '../src/qa-editor-game.js';
import { editorPlaces, type EditorPlace, type EditorRow } from '../src/qa-editor-plan.js';
import { NotCovered, plainReason, type EditorRun } from '../src/qa-editor-run.js';

type Point = { x: number; y: number };
type Element = { shown?: boolean; enabled?: boolean; pressed?: boolean; click?(): void };
const CARD = '.scr .tile[aria-pressed]';
type Scene = { id: string; name?: string; pieces: number };

const cards = (label: string) => ({
  id: label,
  label,
  kind: 'assets' as const,
  items: [{ id: 'floor', label: 'Floor' }],
});
const placeOf = (canvas: 'arena' | 'level', chip: string): EditorPlace => {
  const pool = { id: 'scenes', label: 'Scenes', kind: 'scenes' as const, pool: { label: 'Pool' } };
  const subcategories = [...(canvas === 'level' ? [pool] : []), cards('Cards')];
  const category = { id: canvas, label: 'Stage', icon: 'monster' as const, canvas, subcategories };
  return editorPlaces([category], []).find(({ label }) => label === `Stage > ${chip}`)!;
};
export const arenaCards = placeOf('arena', 'Cards');
export const mapCards = placeOf('level', 'Cards');
export const mapScenes = placeOf('level', 'Scenes');

type Faults = {
  /** Whether the open scene or the arena takes a card there. The level without a scene never does. */
  takes?(spot: Point): boolean;
  /** It marks a spot that it refuses. */
  marks?: boolean;
  /** Its server keeps what is drawn. */
  saves?: boolean;
  /** Why the game does not play a scene. */
  tries?(pieces: number): string | undefined;
  /** The game answers a try at all. */
  answers?: boolean;
};

/** What the editor, its server and its game hold. */
class Stage {
  url = 'https://app.test/g/game';
  chip = '';
  hand = false;
  marked = false;
  toast = false;
  fight = 0;
  log: GameMessage[] = [];
  readonly scenes: Scene[] = [];
  /** Every tap with a card in hand, and whether a scene was open then. */
  readonly taps: { spot: Point; onScene: boolean }[] = [];
  /** The pieces of the open scene after each step, the step it is at, and what the page saved last. */
  steps = [0];
  at = 0;
  saved = 0;
  private made = 0;
  constructor(
    readonly canvas: string | undefined,
    readonly faults: Required<Faults>,
  ) {}

  get open() {
    return this.scenes.find(({ id }) => id === new URL(this.url).searchParams.get('scene'));
  }
  get dirty() {
    return this.steps[this.at] !== this.saved;
  }
  private say(t: string, payload: unknown) {
    this.log.push({ way: 'in', id: String(this.log.length), t, payload });
  }
  private reply(refused?: string) {
    const replyTo = this.log.at(-1)!.id;
    this.log.push({ way: 'out', t: 'editor.scene.loaded', replyTo, payload: { ok: true, refused } });
  }
  mode(mode: 'play' | 'edit') {
    if (this.fight) this.layout(mode);
    this.say('mode.set', { mode });
  }
  private layout(phase: string) {
    this.say('editor.arena', { phase, layout: Array(this.fight).fill({ enemy: 'scout' }) });
  }
  private load(extra = {}) {
    const objects = Array(this.saved).fill({ asset: 'floor' });
    this.say('editor.scene.load', { doc: { scene: this.open!.id, objects }, ...extra });
  }
  show(id: string) {
    this.url = `https://app.test/g/game?scene=${id}`;
    [this.steps, this.at, this.saved] = [[0], 0, 0];
    this.load();
    this.reply('empty');
  }
  create(name?: string) {
    const scene: Scene = { id: `scene-${(this.made += 1)}`, name, pieces: 0 };
    this.scenes.push(scene);
    return scene;
  }
  drop(id: string) {
    this.scenes.splice(
      this.scenes.findIndex((scene) => scene.id === id),
      1,
    );
  }
  private draw(change: number) {
    this.steps = [...this.steps.slice(0, this.at + 1), this.steps[this.at]! + change];
    this.at += 1;
  }
  tap(spot: Point) {
    const onScene = this.open !== undefined;
    if (!this.hand) {
      if (onScene) this.draw(-1); /* The Trash tool. */
      return;
    }
    this.taps.push({ spot, onScene });
    const taken = this.faults.takes(spot) && (onScene || this.canvas === 'arena');
    this.marked = !taken && this.faults.marks;
    if (!taken) return;
    this.hand = false;
    if (onScene) return this.draw(1);
    this.fight += 1;
    this.layout('edit');
  }
  save() {
    this.saved = this.steps[this.at]!;
    if (this.faults.saves) this.open!.pieces = this.saved;
    this.load();
    this.reply(this.faults.tries(this.saved));
  }
  tryScene() {
    this.load({ try: true });
    const refused = this.faults.tries(this.saved);
    if (this.faults.answers) this.reply(refused);
    this.toast = !this.faults.answers || refused !== undefined;
    if (!this.toast) this.mode('play');
  }
  goto(to: string) {
    [this.url, this.log, this.fight, this.hand, this.marked] = [to, [], 0, false, false];
    if (this.open) this.show(this.open.id);
  }
}

/** What the walk presses and reads, by its name or its class. */
function elementOf(stage: Stage, key: string): Element | undefined {
  const { open, dirty, chip } = stage;
  const elements: Record<string, Element> = {
    'New scene': { click: () => stage.show(stage.create().id) },
    'Scene name': {},
    'Search assets': {},
    'Try it': { shown: open !== undefined && chip === 'Scenes', click: () => stage.tryScene() },
    Play: { click: () => stage.mode('play') },
    Edit: { click: () => stage.mode('edit') },
    Trash: { click: () => (stage.hand = false) },
    Undo: { click: () => (stage.at -= 1) },
    Redo: { click: () => (stage.at += 1) },
    '.map-save': { shown: open !== undefined, enabled: dirty, click: () => stage.save() },
    [CARD]: { click: () => (stage.hand = true) },
    '.gst': { shown: stage.marked },
    '.ogm-glass-toast': { shown: stage.toast },
    '[data-editor-nav="right"] .sect': {},
  };
  const name = Object.keys(elements).find((one) => one === key || (/^[.[]/u.test(one) && key.includes(one)));
  if (name) return elements[name];
  if (['Scenes', 'Cards'].includes(key)) return { pressed: chip === key, click: () => (stage.chip = key) };
  const draft = stage.scenes.find((scene) => key === `Delete ${scene.name} draft`);
  return draft && { click: () => stage.drop(draft.id) };
}

function fakePage(stage: Stage) {
  const locator = (key: string): object => {
    const element = () => elementOf(stage, key);
    const shown = () => element() !== undefined && element()!.shown !== false;
    const itself = () => locator(key);
    return {
      ...{ first: itself, and: itself, filter: itself, locator, getByRole },
      async click() {
        if (!shown() || element()!.enabled === false) throw new Error(`${key} cannot be pressed`);
        element()!.click?.();
      },
      async waitFor() {
        if (!shown()) throw new Error(`${key} did not show up`);
      },
      isVisible: async () => shown(),
      isEnabled: async () => shown() && element()!.enabled !== false,
      count: async () => Number(shown()),
      getAttribute: async (name: string) => (name === 'aria-pressed' ? String(element()?.pressed === true) : 'Floor'),
      hover: async () => void (stage.marked = false),
      fill: async (name: string) => void (stage.open!.name = name),
      press: async () => undefined,
      innerText: async () => 'Editor check phone: the game did not answer',
      boundingBox: async () => ({ x: 12, y: 400, width: 366, height: 360 }),
    };
  };
  const getByRole = (_role: string, { name = '' }: { name?: string | RegExp } = {}) =>
    locator(name instanceof RegExp ? CARD : name);
  return {
    ...{ locator, getByRole, url: () => stage.url, goto: async (to: string) => stage.goto(to) },
    waitForTimeout: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
    mouse: { click: async (x: number, y: number) => stage.tap({ x, y }) },
    /* Asked about spots, it says that nothing lies over them; else it is asked how the game is. */
    evaluate: async (_: unknown, spots?: Point[]) =>
      spots?.map(() => true) ?? { bridgeState: 'ready', saved: 'saved', readOnly: false },
  };
}

/** An editor on a phone, with its server and its game, as far as the walk through this place touches them. */
export function fakeEditor(place: EditorPlace, faults: Faults = {}) {
  const tries = (pieces: number) => (pieces ? undefined : 'empty');
  const stage = new Stage(place.category.canvas, {
    ...{ takes: () => true, marks: true, saves: true, tries, answers: true },
    ...faults,
  });
  const { scenes } = stage;
  const rows: EditorRow[] = [];
  const page = fakePage(stage);
  const call = async (method: string, path: string, body?: { name?: string }) => {
    const id = path.split('/')[3];
    if (method === 'POST') return { doc: { scene: stage.create(body?.name).id } };
    if (method === 'PATCH') return stage.drop(id!);
    const objects = Array(scenes.find((scene) => scene.id === id)?.pieces ?? 0).fill({ asset: 'floor' });
    return id ? { rev: 1, doc: { objects } } : { scenes: scenes.map((scene) => ({ ...scene })) };
  };
  const run = {
    ...{ page, rows, saves: [], draft: {}, waitMs: 300_000, origin: 'https://app.test', gameId: 'game' },
    size: { id: 'phone', width: 390, height: 844 },
    panel: page.locator('panel'),
    board: { isVisible: async () => true },
    game: { messages: async () => stage.log, ready: async () => ({ manifest: {} }) },
    api: { call, design: async () => ({ rev: 1, doc: {} }) },
    shot: async () => 'still.png',
    add: (row: Omit<EditorRow, 'size'>) => void rows.push({ size: 'phone', ...row }),
    async step(where: string, step: string, act: () => Promise<unknown>) {
      try {
        const answer = await act();
        run.add({ place: where, step, status: 'passed' });
        return answer;
      } catch (error) {
        const status = error instanceof NotCovered ? 'not covered' : 'failed';
        run.add({ place: where, step, status, reason: plainReason(error) });
      }
    },
  };
  return {
    run: run as unknown as EditorRun,
    place,
    stage,
    failed: () => rows.filter(({ status }) => status === 'failed').map(({ step, reason }) => `${step}: ${reason}`),
    passed: () => rows.filter(({ status }) => status === 'passed').map(({ step }) => step),
  };
}
