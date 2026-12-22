import type { TouchContact } from '@ogm/contracts/input';

import type { PointerRect } from './pointer-cursor.js';
import { PointerTouch } from './pointer-touch.js';

/** Takes the touches that land on the game, behind the stick and buttons, so a finger on each works at once. */
export class TouchSurface {
  private readonly surface: HTMLElement;
  private readonly contacts: PointerTouch;
  private readonly lifecycle = new AbortController();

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
    );
    /* The game takes a mouse or pen itself, so the surface gives way like the touch controls do. */
    const other = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') overlay.noteKeyboardInput();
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

  /** Contacts for a frame that is about to leave anyway, which keeps a moving stick within the bridge's rate limit. */
  take(): TouchContact[] {
    return this.contacts.take();
  }

  cancel(): void {
    this.contacts.cancel();
  }

  dispose(): void {
    this.lifecycle.abort();
    this.surface.remove();
  }
}
