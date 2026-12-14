import { join } from 'node:path';

import type { Frame, Page } from 'playwright';

import { fakePadSpec, installFakePad, resolvePadStep, type FakePadSpec } from '../handheld/pad.js';
import { describeStep, fill, type ExpectStep, type Step } from './journey.js';
import { frame, isBlank, isChanged, pixelStats } from './pixels.js';
import { redactJoinTokens } from './open.js';
import { hostControl } from './host-control.js';

const POLL_MS = 100;
const INPUT = new Set<Step['do']>(['goto', 'click', 'tap', 'press', 'pad', 'swipe']);

export type StepResult = {
  index: number;
  step: string;
  ok: boolean;
  ms: number;
  error?: string;
  /** The still taken by a `shot` step, or at an `expect` (for `gm qa look`), relative to the run directory. */
  shot?: string;
  look?: string;
  /** Milliseconds since the run's start when an expect was met; the room check compares these across clients. */
  metAt?: number;
};

/** Drives one page with real input: mouse or touch, keyboard, CDP touch swipes. */
export class Player {
  readonly vars: Record<string, string>;
  private shots = 0;
  /** The frame before the latest input (or `mark`); a `changed` expect compares against it, then clears it. */
  private before: Buffer | undefined;
  /** When the first input step began (epoch ms); the clip starts just before it. */
  firstInputAt: number | undefined;

  readonly label: string;
  private readonly touch: boolean;
  private readonly startedAt: number;
  private target: Page | Frame;
  private readonly autoGameFrame: boolean;
  private readonly padSpec: FakePadSpec;

  constructor(
    readonly page: Page,
    readonly outDir: string,
    options: {
      label: string;
      touch: boolean;
      vars?: Record<string, string>;
      startedAt?: number;
      target?: Frame;
      autoGameFrame?: boolean;
      padSpec?: FakePadSpec;
    },
  ) {
    this.label = options.label;
    this.touch = options.touch;
    this.vars = options.vars ?? {};
    this.startedAt = options.startedAt ?? Date.now();
    this.target = options.target ?? page;
    this.autoGameFrame = options.autoGameFrame ?? false;
    this.padSpec = options.padSpec ?? fakePadSpec();
  }

  /** Keep the same journey and still sequence when a local shell remounts its frame. */
  retarget(frame: Frame): void {
    this.target = frame;
  }

  private point([fx, fy]: readonly [number, number]): { x: number; y: number } {
    const size = this.page.viewportSize() ?? { width: 1280, height: 720 };
    return { x: Math.round(fx * size.width), y: Math.round(fy * size.height) };
  }

  private async locator(step: { text?: string; selector?: string }) {
    if (step.selector === undefined && step.text !== undefined) {
      const host = hostControl(this.page, fill(step.text, this.vars));
      if (host) return host;
    }
    const deadline = Date.now() + 30_000;
    for (;;) {
      const game = await this.hostedGameFrame(Math.max(1, deadline - Date.now()));
      const targets = game ? [game] : this.target === this.page ? this.page.frames() : [this.target];
      for (const target of targets) {
        const locator =
          step.selector !== undefined
            ? target.locator(fill(step.selector, this.vars)).first()
            : target.getByText(fill(step.text ?? '', this.vars), { exact: true }).first();
        if (await locator.isVisible().catch(() => false)) return locator;
      }
      if (Date.now() >= deadline) throw new Error(`Element not found: ${step.selector ?? step.text ?? ''}`);
      await this.page.waitForTimeout(POLL_MS);
    }
  }

  private async hostedGameFrame(timeoutMs = 30_000): Promise<Frame | undefined> {
    if (this.target !== this.page || !this.autoGameFrame) return undefined;
    const url = new URL(this.page.url());
    if (!/^\/g\/[^/]+\/?$/.test(url.pathname)) return undefined;
    const element = await this.page.locator('iframe[title="Game"]').first().elementHandle({ timeout: timeoutMs });
    const game = await element?.contentFrame();
    if (!game) throw new Error('game frame is unavailable');
    return game;
  }

  private async pixels(timeoutMs = 30_000): Promise<Buffer> {
    const target = (await this.hostedGameFrame(timeoutMs)) ?? this.target;
    if (target === this.page) return frame(this.page);
    const element = await (target as Frame).frameElement();
    const box = await element.boundingBox();
    if (!box) throw new Error('game frame is not visible');
    const border = await element.evaluate((node) => {
      const style = getComputedStyle(node as Element);
      return [style.borderLeftWidth, style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth].map(
        parseFloat,
      );
    });
    const [left, top, right, bottom] = border;
    const previous = await element.getAttribute('data-gm-qa-pixels');
    await element.evaluate((node) => (node as Element).setAttribute('data-gm-qa-pixels', ''));
    const style = await this.page.addStyleTag({
      content: 'html * { visibility: hidden !important } iframe[data-gm-qa-pixels] { visibility: visible !important }',
    });
    try {
      if (!(await style.evaluate((node) => Boolean((node as HTMLStyleElement).sheet))))
        throw new Error('cannot isolate game frame pixels from shell overlays');
      return await this.page.screenshot({
        scale: 'css',
        clip: {
          x: box.x + left!,
          y: box.y + top!,
          width: box.width - left! - right!,
          height: box.height - top! - bottom!,
        },
      });
    } finally {
      await style.evaluate((node) => (node as Element).remove());
      await element.evaluate((node, value) => {
        if (value === null) (node as Element).removeAttribute('data-gm-qa-pixels');
        else (node as Element).setAttribute('data-gm-qa-pixels', value);
      }, previous);
    }
  }

  async shot(name: string): Promise<string> {
    this.shots += 1;
    const file = `${this.label.replaceAll(':', '-')}-${String(this.shots).padStart(2, '0')}-${name}.png`;
    await this.page.screenshot({ path: join(this.outDir, file) });
    return file;
  }

  /** Takes the frame a later `changed` expect compares against, for a page that waits on someone else's input. */
  async mark(): Promise<void> {
    this.before = await this.pixels();
  }

  /** Waits until the expect holds; throws with what was missing after `timeoutMs`. */
  async expect(step: ExpectStep): Promise<number> {
    const deadline = Date.now() + step.timeoutMs;
    const before = step.pixels === 'changed' ? (this.before ?? (await this.pixels(step.timeoutMs))) : undefined;
    if (step.pixels === 'changed') this.before = undefined;
    const text = step.text !== undefined ? fill(step.text, this.vars) : undefined;
    for (;;) {
      let missing = '';
      if (text !== undefined) {
        const game = await this.hostedGameFrame(Math.max(1, deadline - Date.now()));
        const bodies = await Promise.all(
          (game ? [game] : this.target === this.page ? this.page.frames() : [this.target]).map((target) =>
            target
              .locator('body')
              .innerText({ timeout: Math.max(1, deadline - Date.now()) })
              .catch(() => ''),
          ),
        );
        if (!bodies.some((body) => body.includes(text))) missing = `text "${text}"`;
      }
      if (!missing && step.roomClients !== undefined) {
        const connected = await this.page
          .evaluate(() => {
            const host = (
              window as unknown as {
                __ogmHost?: {
                  room?: { state(): { status?: string; members?: Record<string, { connected?: boolean }> } };
                };
              }
            ).__ogmHost;
            const room = host?.room?.state();
            return room?.status === 'connected'
              ? Object.values(room.members ?? {}).filter((member) => member.connected).length
              : 0;
          })
          .catch(() => 0);
        if (connected < step.roomClients) missing = `room with ${step.roomClients} connected clients`;
      }
      if (!missing && step.pixels) {
        const stats = await pixelStats(
          this.page,
          await this.pixels(Math.max(1, deadline - Date.now())),
          before,
          step.region,
        );
        if (step.pixels === 'nonblank' && isBlank(stats)) missing = 'non-blank pixels';
        if (step.pixels === 'changed' && !isChanged(stats)) missing = 'changed pixels';
      }
      if (!missing) return Date.now() - this.startedAt;
      if (Date.now() >= deadline) throw new Error(`missing ${missing} after ${step.timeoutMs}ms`);
      await this.page.waitForTimeout(POLL_MS);
    }
  }

  async swipe(from: readonly [number, number], to: readonly [number, number], ms: number): Promise<void> {
    const a = this.point(from);
    const b = this.point(to);
    const cdp = await this.page.context().newCDPSession(this.page);
    const moves = Math.max(2, Math.round(ms / 16));
    try {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [a] });
      for (let i = 1; i <= moves; i += 1) {
        const t = i / moves;
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: Math.round(a.x + (b.x - a.x) * t), y: Math.round(a.y + (b.y - a.y) * t) }],
        });
        await this.page.waitForTimeout(ms / moves);
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } finally {
      await cdp.detach();
    }
  }

  /** Runs one step. Never throws: a failed step comes back with `ok: false` and its error. */
  async run(step: Step, index: number): Promise<StepResult> {
    const started = Date.now();
    const result: StepResult = { index, step: redactJoinTokens(describeStep(step)), ok: true, ms: 0 };
    try {
      if (this.autoGameFrame && step.do === 'goto') this.before = undefined;
      if (INPUT.has(step.do) && !(this.autoGameFrame && step.do === 'goto')) {
        this.firstInputAt ??= started;
        this.before = await this.pixels();
      }
      switch (step.do) {
        case 'goto':
          await this.page.goto(fill(step.url, this.vars), { waitUntil: 'load' });
          break;
        case 'click':
          await (await this.locator(step)).click();
          break;
        case 'tap':
          if (step.at) {
            const { x, y } = this.point(step.at);
            if (this.touch) await this.page.touchscreen.tap(x, y);
            else await this.page.mouse.click(x, y);
          } else if (this.touch) await (await this.locator(step)).tap();
          else await (await this.locator(step)).click();
          break;
        case 'press':
          for (let i = 0; i < step.times; i += 1) {
            await this.page.keyboard.down(step.key);
            await this.page.waitForTimeout(step.holdMs);
            await this.page.keyboard.up(step.key);
          }
          break;
        case 'pad': {
          const { buttons, axes } = resolvePadStep(step, this.padSpec);
          const installed = await this.page.evaluate(
            (id) => window.__ogmPad?.spec.id === id && navigator.getGamepads()[0]?.id === id,
            this.padSpec.id,
          );
          if (!installed) {
            if (buttons.length === 0) {
              throw new Error('pad needs a button on its first step to claim the controller');
            }
            await this.page.evaluate(installFakePad, this.padSpec);
          }
          await this.page.evaluate(({ buttons, axes }) => window.__ogmPad!.set(buttons, axes), { buttons, axes });
          try {
            await this.page.waitForTimeout(step.holdMs);
          } finally {
            await this.page.evaluate(() => window.__ogmPad?.release());
          }
          // Let the host observe neutral before the next step can press the same button again.
          await this.page.waitForTimeout(50);
          break;
        }
        case 'swipe':
          await this.swipe(step.from, step.to, step.ms);
          break;
        case 'wait':
          await this.page.waitForTimeout(step.ms);
          break;
        case 'shot':
          result.shot = await this.shot(step.name);
          break;
        case 'read':
          this.vars[step.as] = step.url
            ? this.page.url()
            : (await (await this.locator({ selector: step.selector ?? '' })).innerText()).trim();
          if (!this.vars[step.as]) throw new Error(`{${step.as}} read an empty value`);
          break;
        case 'expect':
          result.metAt = await this.expect(step);
          if (step.look) {
            result.look = step.look;
            result.shot = await this.shot(`look-${index}`);
          }
          break;
      }
    } catch (error) {
      result.ok = false;
      result.error = redactJoinTokens((error instanceof Error ? error.message : String(error)).split('\n')[0] ?? '');
      if (step.do === 'expect' && step.look) result.look = step.look;
      result.shot ??= await this.shot(`fail-${index}`).catch(() => undefined);
    }
    result.ms = Date.now() - started;
    return result;
  }

  /** Runs steps in order and stops at the first failure (later steps would only report its consequences). */
  async runAll(steps: readonly Step[], offset = 0): Promise<StepResult[]> {
    const results: StepResult[] = [];
    for (const [i, step] of steps.entries()) {
      const result = await this.run(step, offset + i);
      results.push(result);
      if (!result.ok) break;
    }
    return results;
  }
}
