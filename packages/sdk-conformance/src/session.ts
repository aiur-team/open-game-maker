import type { Patch } from '@ogm/contracts/bridge';
import type { ArenaUpdate, GameManifest, PlacementResult, SaveData } from '@ogm/contracts/game';
import type { ActionFrame } from '@ogm/contracts/input';
import type { Browser, BrowserContext, Frame, Page } from 'playwright';
import { labelled } from '@ogm/gm-verify';

import type { FramePoint, GameText, OpenOptions, Session, SuspendObservation, TargetHit } from './types.js';

export const READY_TIMEOUT_MS = 60_000;
const GLOBAL_NAMES = ['__gm', 'render_game_to_text', 'advanceTime', '__frame', '__ready', '__marks'];

/** The game never reached `ready`; `detail` carries the reason and the console tail. */
export class BootError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = 'BootError';
  }
}

export type Origins = { host: string; games: Record<OpenOptions['build'], string> };

let rev = 0;

export class BrowserSession implements Session {
  private constructor(
    private readonly context: BrowserContext,
    private readonly page: Page,
    private readonly game: Frame,
    private readonly pageErrors: string[],
    private readonly consoleTail: string[],
    readonly manifest: GameManifest,
    readonly support?: readonly string[],
  ) {}

  static async open(browser: Browser, origins: Origins, options: OpenOptions): Promise<BrowserSession> {
    const context = await browser.newContext({ viewport: options.viewport });
    const consoleTail: string[] = [];
    const pageErrors: string[] = [];
    try {
      const page = await context.newPage();
      page.on('console', (entry) => {
        if (entry.type() === 'error') consoleTail.push(entry.text());
      });
      page.on('pageerror', (error) => {
        pageErrors.push(String(error));
        consoleTail.push(String(error));
      });
      const url = new URL(origins.host);
      url.searchParams.set('game', origins.games[options.build]);
      url.searchParams.set('build', options.build);
      url.searchParams.set('caps', options.capabilities.join(','));
      if (options.save) url.searchParams.set('hold', '1');
      if (options.scenario) url.searchParams.set('scenario', options.scenario);
      await page.goto(url.href);
      await page.waitForFunction(() => window.__conf?.manifest !== null || window.__conf?.failure !== null, null, {
        timeout: READY_TIMEOUT_MS,
      });
      const failure = await page.evaluate(() => window.__conf.failure);
      if (failure) throw new Error(failure);
      const manifest = (await page.evaluate(() => window.__conf.manifest))!;
      if (options.save) await page.evaluate((save) => window.__conf.startFrom(save), options.save);
      const game = page.frames().find((frame) => frame.url().includes('/g/conf/'));
      if (!game) throw new Error('game frame is missing');
      /* Templates send `ready` at boot, then hold `__ready` false until their renderer compiles. */
      if (options.build === 'test') {
        await game.waitForFunction(() => (window as { __ready?: boolean }).__ready === true, null, {
          timeout: READY_TIMEOUT_MS,
        });
      }
      if (pageErrors.length > 0) throw new Error(`page error during boot: ${pageErrors[0]}`);
      await page.evaluate(({ width, height, safe }) => window.__conf.setViewport(width, height, safe), {
        ...options.viewport,
        safe: options.safe,
      });
      const support = await page.evaluate(() => window.__conf.support);
      return new BrowserSession(context, page, game, pageErrors, consoleTail, manifest, support);
    } catch (error) {
      await context.close();
      const reason = error instanceof Error ? error.message.split('\n')[0] : String(error);
      throw new BootError([reason, ...consoleTail.slice(-5)].join(' | '));
    }
  }

  async tap(step: string): Promise<void> {
    const at = /^@([\d.]+),([\d.]+)$/u.exec(step);
    if (at) {
      const canvas = this.game.locator('canvas').first();
      const box = await canvas.boundingBox({ timeout: 15_000 });
      if (!box) throw new Error('game canvas is not visible');
      await canvas.click({ position: { x: box.width * Number(at[1]), y: box.height * Number(at[2]) } });
    } else await labelled(this.game, step).filter({ visible: true }).first().click({ timeout: 15_000 });
    await this.idle(500);
  }

  async backShown(): Promise<boolean> {
    return this.page.evaluate(async () => {
      await window.__conf.barrier();
      return window.__conf.back;
    });
  }

  async advanceTime(ms: number): Promise<void> {
    await this.request('test.advanceTime', { ms });
  }

  async setSeed(seed: number): Promise<void> {
    await this.request('test.setSeed', { seed });
  }

  async press(actions: ActionFrame['actions']): Promise<void> {
    /* As a pad sends it: a game keeps it until the next frame. `test.inject` lasts for one step. */
    await this.sendAndSettle('input.frame', { playerIndex: 0, tick: 0, source: 'gamepad', actions });
  }

  async text(): Promise<GameText> {
    return (await this.request('test.renderGameToText', {})) as GameText;
  }

  async applyDesign(doc: unknown, patches: Patch[]): Promise<'live' | 'restart-scene'> {
    rev += 1;
    const outcome = await this.page.evaluate(
      async ({ doc, patches, rev }) => {
        const conf = window.__conf;
        const before = conf.errors.length;
        conf.send('design.apply', { rev, doc, patches });
        await conf.barrier();
        const applied = conf.applied.find((entry) => entry.rev === rev);
        return applied ? { result: applied.result } : { error: conf.errors.slice(before).join('; ') || 'no reply' };
      },
      { doc, patches, rev },
    );
    if ('error' in outcome) throw new Error(outcome.error);
    return outcome.result as 'live' | 'restart-scene';
  }

  async restore(save: SaveData<unknown>): Promise<void> {
    const errors = await this.sendAndSettle('save.restore', save);
    if (errors.length > 0) throw new Error(errors.join('; '));
  }

  async pause(): Promise<void> {
    await this.sendAndSettle('lifecycle.pause', {});
  }

  async suspend(): Promise<SuspendObservation> {
    return this.page.evaluate(() => window.__conf.suspend());
  }

  async resume(): Promise<void> {
    await this.sendAndSettle('lifecycle.resume', {});
  }

  async saves(): Promise<SaveData<unknown>[]> {
    return this.page.evaluate(() => structuredClone(window.__conf.saves));
  }

  async idle(ms: number): Promise<void> {
    await this.game.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
    await this.page.waitForTimeout(ms);
  }

  async validatePlacement(prefab: string, position: [number, number, number]) {
    return this.page.evaluate(
      async ({ prefab, position }) => {
        const conf = window.__conf;
        const before = conf.placements.length;
        conf.send('editor.validatePlacement', { prefab, pose: { position } });
        await conf.barrier();
        return conf.placements[before] ?? null;
      },
      { prefab, position },
    );
  }

  async setMode(mode: 'play' | 'edit'): Promise<void> {
    const errors = await this.sendAndSettle('mode.set', { mode });
    if ((await this.text()).mode !== mode) throw new Error(errors.join('; ') || `no ${mode} mode`);
    if (!this.manifest.capabilities.includes('live-edit')) return;
    /* The app also asks these, and holds their clock. */
    type Changed = { ok: boolean; error?: string };
    const { ok, error } = await this.ask<Changed>(`mode:${mode}`, {}, 'mode.changed');
    if (!ok) throw new Error(error ?? `no live ${mode} mode`);
  }

  async project(at: FramePoint, prefab: string): Promise<[number, number, number] | null> {
    type Projected = { position: [number, number, number] | null };
    return (await this.ask<Projected>('editor.project', { ...at, prefab }, 'editor.projected')).position;
  }

  async draw(): Promise<void> {
    /* A test build draws only with its clock, which stands still while it is edited. This draws by itself. */
    await this.game.evaluate(() => (window as { __gm?: { renderTrailer?(): void } }).__gm?.renderTrailer?.());
    await this.idle(50);
  }

  async places(ids: readonly string[]): Promise<Record<string, FramePoint | null>> {
    await this.draw();
    type Report = { things: ({ id: string } & Partial<FramePoint>)[] };
    const { things } = await this.ask<Report>('editor.track', { ids }, 'editor.screen');
    await this.sendAndSettle('editor.track', { ids: [] });
    const at = ({ x, y }: Partial<FramePoint>) => (x === undefined || y === undefined ? null : { x, y });
    return Object.fromEntries(things.map((thing) => [thing.id, at(thing)]));
  }

  async arena(update: ArenaUpdate): Promise<void> {
    const errors = await this.sendAndSettle('editor.arena', update);
    if (errors.length > 0) throw new Error(errors.join('; '));
  }

  mark(): Promise<PlacementResult> {
    return this.ask('editor.mark', {}, 'editor.marked');
  }

  again(): Promise<PlacementResult> {
    return this.ask('editor.start', { at: 'mark' }, 'editor.started');
  }

  async scan(n: number): Promise<TargetHit[]> {
    return this.page.evaluate((n) => window.__conf.scan(n), n);
  }

  async still(path: string): Promise<{ colours: number }> {
    const png = await this.page.screenshot({ path });
    return { colours: await this.page.evaluate((png) => window.__conf.colours(png), png.toString('base64')) };
  }

  async picture(): Promise<string> {
    return (await this.page.screenshot()).toString('base64');
  }

  async changedPixels(before: string, after: string): Promise<number> {
    return this.page.evaluate(([before, after]) => window.__conf.changedPixels(before, after), [
      before,
      after,
    ] as const);
  }

  async globals(): Promise<string[]> {
    return this.game.evaluate((names) => names.filter((name) => name in window), GLOBAL_NAMES);
  }

  async close(): Promise<void> {
    await this.context.close();
    if (this.pageErrors.length > 0) {
      throw new BootError([`page error during run: ${this.pageErrors[0]}`, ...this.consoleTail.slice(-5)].join(' | '));
    }
  }

  /** The game's first answer to a message. Rejects with its errors when there is none. */
  private async ask<Answer>(type: string, payload: unknown, answer: string): Promise<Answer> {
    const asked = { type, payload, answer };
    const { answers, errors } = await this.page.evaluate(
      ({ type, payload, answer }) => window.__conf.ask(type, payload, answer),
      asked,
    );
    if (answers.length === 0) throw new Error(errors.join('; ') || `no answer to ${type}`);
    return answers[0] as Answer;
  }

  private request(type: string, payload: unknown): Promise<unknown> {
    return this.page.evaluate(({ type, payload }) => window.__conf.request(type, payload), { type, payload });
  }

  private sendAndSettle(type: string, payload: unknown): Promise<string[]> {
    return this.page.evaluate(
      async ({ type, payload }) => {
        const conf = window.__conf;
        const before = conf.errors.length;
        conf.send(type, payload);
        await conf.barrier();
        return conf.errors.slice(before);
      },
      { type, payload },
    );
  }
}
