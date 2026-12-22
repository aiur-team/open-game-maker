import type { ActionValue, RigInputMapping } from '@ogm/contracts';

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
  private readonly taps = new Set<string>();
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
    if (this.sinceSample.has(event.code) && /\.(up|down|left|right)$/.test(action)) this.taps.add(event.code);
    this.pressed.delete(event.code);
    this.emit();
  };

  private readonly onBlur = () => {
    this.pressed.clear();
    this.clearPending();
    this.emit();
  };

  clearPending(): void {
    this.sinceSample.clear();
    this.taps.clear();
  }

  reset(): void {
    this.pressed.clear();
    this.clearPending();
    this.emit();
  }

  sample(): Record<string, ActionValue> | undefined {
    const codes = new Set(this.pressed);
    const opposite: Record<string, string> = { up: 'down', down: 'up', left: 'right', right: 'left' };
    for (const code of this.taps) {
      const action = this.actionFor(code);
      const match = action && /^(.*)\.(up|down|left|right)$/.exec(action);
      if (!match) continue;
      const inverse = `${match[1]}.${opposite[match[2]!]}`;
      if (![...this.pressed].some((held) => this.actionFor(held) === inverse)) codes.add(code);
    }
    const hasTaps = codes.size !== this.pressed.size;
    this.clearPending();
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
