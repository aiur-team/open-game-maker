import type { GameManifest } from '@ogm/contracts/game';

export type ControlInputModality = 'touch' | 'gamepad' | 'keyboard';

export class OverlayModality {
  private suppressedUntil = -Infinity;
  private showTimer: ReturnType<typeof setTimeout> | undefined;
  private input: ControlInputModality | undefined;
  /* A mouse press in the play area shows the controls on a computer until the next key or controller input. */
  private mouse = false;
  private readonly subscribers = new Set<() => void>();

  constructor(
    private readonly now: () => number,
    private readonly coarsePointer: () => boolean,
    private readonly deactivate: () => void,
    private readonly refresh: () => void,
  ) {}

  readonly getSnapshot = (): ControlInputModality => this.input ?? (this.coarsePointer() ? 'touch' : 'keyboard');

  readonly subscribe = (listener: () => void): (() => void) => {
    this.subscribers.add(listener);
    return () => this.subscribers.delete(listener);
  };

  noteOther(at: number, fresh = true, deactivate = true, input: 'gamepad' | 'keyboard' = 'keyboard'): void {
    if (this.input === 'touch' && !fresh) return;
    if (deactivate) this.deactivate();
    if (fresh) this.mouse = false;
    if (fresh) this.setInput(input);
    this.suppressedUntil = Math.max(this.suppressedUntil, at + 2_000);
    if (this.showTimer) clearTimeout(this.showTimer);
    this.showTimer = setTimeout(
      () => {
        // A browser may fire a timer a moment early. Asking the clock again would then leave the buttons hidden.
        this.suppressedUntil = -Infinity;
        this.refresh();
      },
      Math.max(0, this.suppressedUntil - this.now()),
    );
    this.refresh();
  }

  /** The app relays gamepad presses as keydowns marked `ogmGamepad`; those count as the pad. */
  noteKey(at: number, deactivate: boolean, event?: Event): void {
    this.noteOther(at, true, deactivate, event && Reflect.get(event, 'ogmGamepad') ? 'gamepad' : 'keyboard');
  }

  noteTouch(): void {
    if (this.input === 'touch') return;
    this.setInput('touch');
    this.suppressedUntil = -Infinity;
    if (this.showTimer) clearTimeout(this.showTimer);
    this.showTimer = undefined;
    this.refresh();
  }

  noteMouse(): void {
    this.mouse = true;
    this.suppressedUntil = -Infinity;
    if (this.showTimer) clearTimeout(this.showTimer);
    this.showTimer = undefined;
    this.refresh();
  }

  /** A press made before the game's manifest arrived must not show controls to a game that takes the mouse. */
  forgetMouse(): void {
    this.mouse = false;
  }

  suppressed(): boolean {
    return this.now() < this.suppressedUntil;
  }

  hidden(): boolean {
    return (!this.coarsePointer() && this.input !== 'touch' && !this.mouse) || this.suppressed();
  }

  dispose(): void {
    if (this.showTimer) clearTimeout(this.showTimer);
    this.subscribers.clear();
  }

  private setInput(input: ControlInputModality): void {
    if (this.input === input) return;
    this.input = input;
    for (const listener of this.subscribers) listener();
  }
}

/** The game plays with the mouse itself: it says so, or has a pointer set (#4537, #4546). */
export function takesMouse(inputs: GameManifest['inputs']): boolean {
  return inputs.mouse === 'game' || Object.values(inputs.controls ?? {}).some((set) => set.kind === 'pointer');
}

export function watchTouch(
  document: Document,
  layer: HTMLElement,
  handlers: { noteTouchInput(): void; noteMouseInput(): void },
): () => void {
  const handle = (event: PointerEvent) => {
    const target = event.target as Node | null;
    if (!target || !(layer.parentElement ?? layer).contains(target)) return;
    if (event.pointerType === 'touch') handlers.noteTouchInput();
    else if (!layer.contains(target) && (event.pointerType === 'mouse' || event.pointerType === 'pen'))
      handlers.noteMouseInput();
  };
  document.addEventListener('pointerdown', handle, { capture: true, passive: true });
  return () => document.removeEventListener('pointerdown', handle, true);
}
