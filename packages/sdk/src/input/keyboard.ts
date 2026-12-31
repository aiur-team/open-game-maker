import type { ActionValue, RigInputMapping } from '@ogm/contracts';

/**
 * How long a press made while nothing samples still counts. It covers the waits of a weak link (measured up to 0.85 s
 * at 200 ms and 3 % stalls, 2.1 s at 300 ms and 5 %); of a longer freeze only the last 2.5 s play, not presses made
 * long before the picture froze.
 */
export const MAX_PRESS_AGE_MS = 2_500;

const preventDefaultCodes = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
]);

export interface RawKey {
  code: string;
  down: boolean;
}

export class KeyboardInput {
  private readonly pressed = new Set<string>();
  private readonly sinceSample = new Set<string>();
  /** Directional taps since the last sample, oldest first: a sample takes those of different actions, the rest wait. */
  private taps: { code: string; at: number }[] = [];
  /** Directional actions the last sample showed, and keys let go since: a press again needs a released sample first. */
  private lastActive = new Set<string>();
  private releasedSince = new Set<string>();
  private readonly hotkeys: Set<string>;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private mapping: RigInputMapping['keyboard'],
    private readonly onActions: (actions: Record<string, ActionValue>) => void,
    private readonly onRawKey: (key: RawKey) => void,
    hotkeys: Iterable<string> = ['Escape'],
    escapeAsAction = false,
    private readonly keyboardAlias?: (code: string) => string | undefined,
  ) {
    this.hotkeys = new Set(hotkeys);
    if (escapeAsAction) this.hotkeys.delete('Escape');
    else this.hotkeys.add('Escape');
    if (canvas.tabIndex < 0) canvas.tabIndex = 0;
    canvas.addEventListener('keydown', this.onKeyDown);
    canvas.addEventListener('keyup', this.onKeyUp);
    canvas.addEventListener('blur', this.onBlur);
  }

  dispose(): void {
    this.canvas.removeEventListener('keydown', this.onKeyDown);
    this.canvas.removeEventListener('keyup', this.onKeyUp);
    this.canvas.removeEventListener('blur', this.onBlur);
  }

  setMapping(mapping: RigInputMapping['keyboard']): void {
    this.pressed.clear();
    this.clearPending();
    this.mapping = { ...mapping };
    this.emit();
  }

  private readonly onKeyDown = (event: KeyboardEvent) => {
    if (
      (event.ctrlKey || event.altKey || event.metaKey) &&
      !/^(Control|Alt|Meta)(Left|Right)$/.test(event.code) &&
      !this.hotkeys.has(event.code)
    )
      return;
    const action = this.actionFor(event.code);
    if (preventDefaultCodes.has(event.code) || action) event.preventDefault();
    if (this.hotkeys.has(event.code)) {
      this.onRawKey({ code: event.code, down: true });
      return;
    }
    if (!action) return;
    if (!this.pressed.has(event.code)) {
      // Focus can return to the canvas while a key from an overlay is still down.
      if (event.repeat) return;
      this.sinceSample.add(event.code);
    }
    this.pressed.add(event.code);
    this.emit();
  };

  private readonly onKeyUp = (event: KeyboardEvent) => {
    const action = this.actionFor(event.code);
    if (preventDefaultCodes.has(event.code) || action) event.preventDefault();
    if (this.hotkeys.has(event.code)) {
      this.onRawKey({ code: event.code, down: false });
      return;
    }
    if (!action) return;
    if (this.sinceSample.has(event.code) && /\.(up|down|left|right)$/.test(action) && this.taps.length < 32)
      this.taps.push({ code: event.code, at: performance.now() });
    this.releasedSince.add(event.code);
    this.pressed.delete(event.code);
    this.emit();
  };

  private readonly onBlur = () => {
    this.pressed.clear();
    this.lastActive.clear();
    this.clearPending();
    this.emit();
  };

  clearPending(): void {
    this.sinceSample.clear();
    this.releasedSince.clear();
    this.taps = [];
  }

  reset(): void {
    this.pressed.clear();
    this.lastActive.clear();
    this.clearPending();
    this.emit();
  }

  sample(): Record<string, ActionValue> | undefined {
    const codes = new Set(this.pressed);
    const opposite: Record<string, string> = { up: 'down', down: 'up', left: 'right', right: 'left' };
    const taken = new Set<string>();
    const left: { code: string; at: number }[] = [];
    const since = performance.now() - MAX_PRESS_AGE_MS;
    this.taps = this.taps.filter((tap) => tap.at >= since);
    const shown = new Set<string>();
    // Pressed (again) since the last sample, which showed its action: this sample shows it let go.
    let changed = false;
    for (const code of this.pressed) {
      const fresh = this.releasedSince.has(code) || this.sinceSample.has(code);
      if (fresh && this.lastActive.has(this.actionFor(code) ?? '')) changed = codes.delete(code);
    }
    // A key held again while its taps play out waits behind them: a tap shown now is the tap, not the held key.
    const behind = new Set([...this.pressed].filter((code) => this.taps.some((tap) => tap.code === code)));
    for (const code of behind) changed = codes.delete(code) || changed;
    for (const tap of this.taps) {
      const { code } = tap;
      const action = this.actionFor(code);
      const match = action && /^(.*)\.(up|down|left|right)$/.exec(action);
      if (!match) continue;
      // One tap per action and sample: a second one, or its opposite, waits. The same direction as the last sample's
      // waits one more, so that a released sample lies between and the game sees two presses, not one long one.
      if (taken.has(match[1]!) || this.lastActive.has(action)) {
        left.push(tap);
        if (!taken.has(match[1]!)) taken.add(match[1]!);
        continue;
      }
      taken.add(match[1]!);
      shown.add(code);
      const inverse = `${match[1]}.${opposite[match[2]!]}`;
      if (![...this.pressed].some((held) => this.actionFor(held) === inverse)) codes.add(code);
    }
    const hasTaps = changed || codes.size !== this.pressed.size;
    this.clearPending();
    this.taps = left;
    // A key this sample showed let go is still to come: let go before the next sample, it counts as a tap.
    for (const code of this.pressed) if (!codes.has(code) || behind.has(code)) this.sinceSample.add(code);
    // A key held again behind its own taps comes after them, with a released sample before it.
    for (const code of this.pressed)
      if (shown.has(code) || left.some((tap) => tap.code === code)) this.releasedSince.add(code);
    this.lastActive = new Set([...codes].map((code) => this.actionFor(code) ?? ''));
    return hasTaps ? this.actionsFor(codes) : undefined;
  }

  private emit(): void {
    this.onActions(this.actionsFor(this.pressed));
  }

  private actionFor(code: string): string | undefined {
    if (this.mapping[code] !== undefined) return this.mapping[code];
    const alias = this.keyboardAlias?.(code);
    return alias ? this.mapping[alias] : undefined;
  }

  private actionsFor(codes: Set<string>): Record<string, ActionValue> {
    const actions: Record<string, ActionValue> = {};
    const vectors = new Map<string, { x: number; y: number }>();
    const directions = new Set<string>();
    for (const code of codes) {
      const action = this.actionFor(code);
      if (!action) continue;
      const directional = /^(.*)\.(up|down|left|right)$/.exec(action);
      if (!directional) {
        actions[action] = true;
        continue;
      }
      if (directions.has(action)) continue;
      directions.add(action);
      const name = directional[1]!;
      const vector = vectors.get(name) ?? { x: 0, y: 0 };
      /* Screen space, like the touch stick, d-pad and gamepad: up is -y (see actionValueSchema). */
      if (directional[2] === 'up') vector.y -= 1;
      else if (directional[2] === 'down') vector.y += 1;
      else if (directional[2] === 'left') vector.x -= 1;
      else vector.x += 1;
      vector.x = Math.max(-1, Math.min(1, vector.x));
      vector.y = Math.max(-1, Math.min(1, vector.y));
      vectors.set(name, vector);
    }
    for (const [name, vector] of vectors) actions[name] = vector;
    return actions;
  }
}
