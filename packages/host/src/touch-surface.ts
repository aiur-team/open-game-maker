import type { TouchContact } from '@ogm/contracts/input';

import type { PointerRect } from './pointer-cursor.js';
import { PointerTouch } from './pointer-touch.js';

/** Takes the touches that land on the game, behind the stick and buttons, so a finger on each works at once. */
export class TouchSurface {
  private readonly surface: HTMLElement;
  private readonly contacts: PointerTouch;
  private readonly lifecycle = new AbortController();
  private pacing = false;
  private waiting: (() => void) | undefined;

  /** `send` gets the contacts that found no other frame to travel on. */
  constructor(
    private readonly options: { layer: HTMLElement; pointerRect?(): PointerRect },
    overlay: { noteKeyboardInput(): void },
    send: (contacts: TouchContact[]) => void,
  ) {
    const { signal } = this.lifecycle;
    this.surface = options.layer.ownerDocument.createElement('div');
    this.surface.dataset.ogmTouchSurface = '';
    Object.assign(this.surface.style, { position: 'absolute', inset: '0', pointerEvents: 'auto', touchAction: 'none' });
    this.contacts = new PointerTouch(
      this.surface,
      () => options.pointerRect?.() ?? options.layer.getBoundingClientRect(),
      () => this.surface.isConnected,
      () => undefined,
      send,
      signal,
      ['touch', 'pen'],
    );
    /* The game takes a mouse itself, so the surface gives way like the touch controls do. */
    const other = (event: PointerEvent) => {
      if (event.pointerType === 'mouse') overlay.noteKeyboardInput();
    };
    for (const type of ['pointermove', 'pointerdown'] as const) this.surface.addEventListener(type, other, { signal });
    this.surface.addEventListener('touchstart', (event) => event.preventDefault(), { passive: false, signal });
  }

  show(shown: boolean): void {
    if (shown === this.surface.isConnected) return;
    if (shown) return this.options.layer.prepend(this.surface);
    this.cancel();
    this.surface.remove();
  }

  /** Contacts for a frame that is about to leave anyway. */
  take(): TouchContact[] {
    return this.contacts.take();
  }

  /** A tap on the stick's area that never steered was meant for what the game shows there. */
  tap(event: PointerEvent): void {
    if (this.surface.isConnected) this.contacts.tap(event);
  }

  /**
   * Sends a stick's moves at most every 16 ms, the newest last. A 120 Hz screen makes more of them than the bridge
   * lets through, and it drops whole frames: the next one repeats the stick, but never a touch that began or ended.
   */
  pace(send: () => void): void {
    if (!this.surface.isConnected) return send();
    if (this.pacing) {
      this.waiting = send;
      return;
    }
    send();
    this.pacing = true;
    setTimeout(() => {
      this.pacing = false;
      const next = this.waiting;
      this.waiting = undefined;
      if (next) this.pace(next);
    }, 16);
  }

  cancel(): void {
    this.waiting = undefined;
    this.contacts.cancel();
  }

  dispose(): void {
    this.waiting = undefined;
    this.lifecycle.abort();
    this.surface.remove();
  }
}
