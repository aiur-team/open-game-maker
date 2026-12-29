import type { GameMessage } from '../src/qa-editor-game.js';
import { editorPlaces, type EditorPlace, type EditorRow } from '../src/qa-editor-plan.js';
import { NotCovered, plainReason, type EditorRun } from '../src/qa-editor-run.js';

type Point = { x: number; y: number };
export type Element = { shown?: boolean; enabled?: boolean; pressed?: boolean; click?(): void };
const CARD = '.scr .tile[aria-pressed]';
type Scene = { id: string; name?: string; held: Step };

const cards = (label: string) => ({
  id: label.toLowerCase(),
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
  /** A placed thing follows a drag, and a card can be dragged onto the stage. */
  drags?: boolean;
  /** What is locked stays where it is. */
  locks?: boolean;
  carries?: boolean;
  /** A real finger, not the mouse. */
  touch?: boolean;
};

/** Where the fixture's cards are, for a press that starts on one. */
const CARDS = { x: 12, y: 400, width: 366, height: 360 };
const onCards = ({ x, y }: Point) => x > CARDS.x && x < CARDS.x + CARDS.width && y > CARDS.y;
/** The pieces of a scene, and how often one was dragged. */
type Step = { pieces: number; moves: number };

const piecesOf = ({ pieces, moves }: Step = { pieces: 0, moves: 0 }) =>
  Array.from({ length: pieces }, (_, index) => ({ asset: 'floor', x: index ? 0 : moves }));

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
  steps: Step[] = [{ pieces: 0, moves: 0 }];
  at = 0;
  saved: Step = this.steps[0]!;
  /** What a drag did to the fight, for its Undo. */
  moves = 0;
  tool = 'Select';
  locked = false;
  /** More to press, and the switches of the fight, for a check of its own. */
  extra: Record<string, Element> = {};
  test: Record<string, unknown> = {};
  /** The press that is going on. */
  private down?: { from: Point; since: number; at: Point; carried?: boolean };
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
  say(t: string, payload: unknown) {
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
    const layout = Array.from({ length: this.fight }, (_, index) => ({
      enemy: 'scout',
      position: [index ? 9 : this.moves, 0, 0],
    }));
    this.say('editor.arena', { phase, layout, test: this.test });
  }
  private load(extra = {}) {
    const objects = piecesOf(this.saved);
    this.say('editor.scene.load', { doc: { scene: this.open!.id, objects }, ...extra });
  }
  show(id: string) {
    this.url = `https://app.test/g/game?scene=${id}`;
    const empty = { pieces: 0, moves: 0 };
    [this.steps, this.at, this.saved] = [[empty], 0, empty];
    this.load();
    this.reply('empty');
  }
  create(name?: string) {
    const scene: Scene = { id: `scene-${(this.made += 1)}`, name, held: { pieces: 0, moves: 0 } };
    this.scenes.push(scene);
    return scene;
  }
  drop(id: string) {
    this.scenes.splice(
      this.scenes.findIndex((scene) => scene.id === id),
      1,
    );
  }
  private draw(pieces: number, moves = 0) {
    const now = this.steps[this.at]!;
    const next = { pieces: now.pieces + pieces, moves: now.moves + moves };
    this.steps = [...this.steps.slice(0, this.at + 1), next];
    this.at += 1;
  }
  undo() {
    if (this.open) return void (this.at -= 1);
    this.moves -= 1;
    this.layout('edit');
  }
  press(at: Point) {
    this.down = { from: at, since: Date.now(), at };
  }
  drag(to: Point) {
    const { down } = this;
    if (!down) return;
    /* A mouse lifts a card at once; a finger has to rest on it first. */
    down.carried ??=
      this.faults.carries && onCards(down.from) && (!this.faults.touch || Date.now() - down.since >= 450);
    down.at = to;
    this.marked = down.carried && !onCards(to) && this.faults.marks && !this.takes(this.aim(to));
  }
  /** A finger covers what it carries: the spot is above it. */
  private aim = ({ x, y }: Point) => ({ x, y: this.faults.touch ? y - 39 : y });
  private takes = (spot: Point) => this.faults.takes(spot) && (this.open !== undefined || this.canvas === 'arena');
  letGo() {
    const { down } = this;
    this.down = undefined;
    this.marked = false;
    if (!down) return;
    if (down.carried) {
      if (onCards(down.at)) return;
      this.hand = true;
      this.tap(this.aim(down.at));
      this.hand = false;
    } else if (this.tool === 'Select' && down.at !== down.from && !onCards(down.from) && this.faults.drags) {
      if (this.locked && this.faults.locks) return;
      if (this.open) return this.draw(0, 1);
      this.moves += 1;
      this.layout('edit');
    }
  }
  tap(spot: Point) {
    const onScene = this.open !== undefined;
    if (!this.hand) {
      if (onScene && this.tool === 'Trash') this.draw(-1);
      return;
    }
    this.taps.push({ spot, onScene });
    const taken = this.takes(spot);
    this.marked = !taken && this.faults.marks;
    if (!taken) return;
    this.hand = false;
    if (onScene) return this.draw(1);
    this.fight += 1;
    this.layout('edit');
  }
  save() {
    this.saved = this.steps[this.at]!;
    if (this.faults.saves) this.open!.held = this.saved;
    this.load();
    this.reply(this.faults.tries(this.saved.pieces));
  }
  tryScene() {
    this.load({ try: true });
    const refused = this.faults.tries(this.saved.pieces);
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
    Trash: { click: () => ([stage.hand, stage.tool] = [false, 'Trash']) },
    /* The second press selects several, and a tap then lets go of the thing that is selected. */
    Select: {
      pressed: stage.tool === 'Select',
      click: () => (stage.tool = stage.tool === 'Select' ? 'Select several' : 'Select'),
    },
    Lock: { shown: !stage.locked, click: () => (stage.locked = true) },
    Unlock: { shown: stage.locked, click: () => (stage.locked = false) },
    Delete: { enabled: !stage.locked },
    Undo: { click: () => stage.undo() },
    Redo: { click: () => (stage.at += 1) },
    '.map-save': { shown: open !== undefined, enabled: dirty, click: () => stage.save() },
    [CARD]: { click: () => (stage.hand = true) },
    '.gst': { shown: stage.marked },
    '.ogm-glass-toast': { shown: stage.toast },
    '[data-editor-nav="right"] .sect': {},
    ...stage.extra,
  };
  const name = Object.keys(elements).find((one) => one === key || (/^[.[]/u.test(one) && key.includes(one)));
  if (name) return elements[name];
  if (['Scenes', 'Cards'].includes(key)) return { pressed: chip === key, click: () => (stage.chip = key) };
  const draft = stage.scenes.find((scene) => key === `Delete ${scene.name} draft`);
  return draft && { click: () => stage.drop(draft.id) };
}

function fakePage(stage: Stage) {
  let last: Point = { x: 0, y: 0 };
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
      boundingBox: async () => CARDS,
      scrollIntoViewIfNeeded: async () => undefined,
    };
  };
  const getByRole = (_role: string, { name = '' }: { name?: string | RegExp } = {}) =>
    locator(name instanceof RegExp ? CARD : name);
  return {
    ...{ locator, getByRole, url: () => stage.url, goto: async (to: string) => stage.goto(to) },
    waitForTimeout: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
    mouse: {
      click: async (x: number, y: number) => stage.tap({ x, y }),
      move: async (x: number, y: number) => stage.drag((last = { x, y })),
      down: async () => stage.press(last),
      up: async () => stage.letGo(),
    },
    /* Asked about spots, it says that nothing lies over them; else it is asked how the game is. */
    evaluate: async (_: unknown, spots?: Point[]) =>
      spots?.map(() => true) ?? { bridgeState: 'ready', saved: 'saved', readOnly: false },
  };
}

/** Chrome's own way to put a finger on the page. */
const touchOf = (stage: Stage) => ({
  async send(_: string, { type, touchPoints: [at] }: { type: string; touchPoints: Point[] }) {
    if (type === 'touchStart') stage.press(at!);
    else if (type === 'touchMove') stage.drag(at!);
    else stage.letGo();
  },
  detach: async () => undefined,
});

/** An editor on a phone, with its server and its game, as far as the walk through this place touches them. */
export function fakeEditor(place: EditorPlace, faults: Faults = {}) {
  const tries = (pieces: number) => (pieces ? undefined : 'empty');
  const stage = new Stage(place.category.canvas, {
    ...{ takes: () => true, marks: true, saves: true, tries, answers: true },
    ...{ drags: true, locks: true, carries: true, touch: false },
    ...faults,
  });
  const { scenes } = stage;
  const rows: EditorRow[] = [];
  const page = fakePage(stage);
  const call = async (method: string, path: string, body?: { name?: string }) => {
    const id = path.split('/')[3];
    if (method === 'POST') return { doc: { scene: stage.create(body?.name).id } };
    if (method === 'PATCH') return stage.drop(id!);
    const objects = piecesOf(scenes.find((scene) => scene.id === id)?.held);
    return id ? { rev: 1, doc: { objects } } : { scenes: scenes.map((scene) => ({ ...scene })) };
  };
  const run = {
    ...{ page, rows, saves: [], draft: {}, waitMs: 300_000, origin: 'https://app.test', gameId: 'game' },
    size: { id: 'phone', width: 390, height: 844, touch: stage.faults.touch },
    context: { newCDPSession: async () => touchOf(stage) },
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
