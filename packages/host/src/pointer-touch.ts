import {
  MAX_TOUCH_BATCH,
  MAX_TOUCH_CONTACTS,
  MAX_TOUCH_ID,
  type ActionFrame,
  type PointerControls,
  type TouchContact,
} from '@ogm/contracts/input';

import { TAP_PULSE_MS } from './overlay-style.js';
import { normalizePointer, type CursorState, type PointerRect } from './pointer-cursor.js';

export function touchFrame(
  controls: PointerControls,
  state: CursorState,
  playerIndex: number,
  tick: number,
  touches: TouchContact[],
): ActionFrame {
  const touch = state.source === 'touch';
  return {
    playerIndex,
    tick,
    source: 'touch',
    touches,
    actions: {
      [controls.position]: state.position,
      [controls.primary]: touch && state.primary,
      [controls.secondary]: touch && state.secondary,
      [controls.drag]: touch && state.drag,
      [controls.zoom]: 0,
    },
  };
}

/** Captures an opted-in game's contacts in the host overlay without collapsing their identities. */
export class PointerTouch {
  private readonly contacts = new Map<number, TouchContact['position']>();
  private readonly taps = new Map<number, ReturnType<typeof setTimeout>>();
  private readonly pending: TouchContact[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly surface: HTMLElement,
    private readonly rect: () => PointerRect,
    private readonly enabled: () => boolean,
    private readonly begin: () => void,
    private readonly send: (contacts: TouchContact[]) => void,
    signal: AbortSignal,
    private readonly types: readonly string[] = ['touch'],
  ) {
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      surface.addEventListener(type, (event) => this.accept(event), { capture: true, signal });
    }
  }

  cancel(): void {
    for (const timer of this.taps.values()) clearTimeout(timer);
    this.taps.clear();
    const pending = [...this.contacts];
    this.contacts.clear();
    for (const [id, position] of pending) this.enqueue({ kind: 'cancel', id, position });
    this.flush();
  }

  flush(): void {
    const contacts = this.take();
    if (contacts.length) this.send(contacts);
  }

  /** Hand over the contacts waiting for the next flush. */
  take(): TouchContact[] {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    return this.pending.splice(0);
  }

  /** Send a touch that another control took and let go as a short tap. */
  tap({ pointerId: id, clientX, clientY }: PointerEvent): void {
    this.endTap(id);
    if (this.contacts.has(id) || this.contacts.size >= MAX_TOUCH_CONTACTS || !this.starts(clientX, clientY)) return;
    const position = normalizePointer(clientX, clientY, this.rect());
    this.contacts.set(id, position);
    this.enqueue({ kind: 'start', id, position });
    const timer = setTimeout(() => this.endTap(id), TAP_PULSE_MS);
    this.taps.set(id, timer);
  }

  /** Whether a touch may start here: on the game's picture, so never in the bars beside it. */
  private starts(x: number, y: number): boolean {
    const { left, top, width, height } = this.rect();
    return x >= left && x <= left + width && y >= top && y <= top + height;
  }

  /** Browsers may reuse the id of a finger that has lifted, so its tap ends before another touch takes that id. */
  private endTap(id: number): void {
    const position = this.contacts.get(id);
    if (!this.taps.has(id) || !position) return;
    clearTimeout(this.taps.get(id));
    this.taps.delete(id);
    this.contacts.delete(id);
    this.enqueue({ kind: 'end', id, position });
  }

  private enqueue(contact: TouchContact): void {
    this.pending.push(contact);
    if (this.pending.length >= MAX_TOUCH_BATCH) this.flush();
    else this.timer ??= setTimeout(() => this.flush(), 34);
  }

  private accept(event: PointerEvent): void {
    if (!this.types.includes(event.pointerType) || !this.enabled()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const id = event.pointerId;
    if (!Number.isSafeInteger(id) || id < 0 || id > MAX_TOUCH_ID) return;
    if (event.type === 'pointerdown') {
      this.endTap(id);
      if (this.contacts.has(id) || this.contacts.size >= MAX_TOUCH_CONTACTS) return;
      if (!this.starts(event.clientX, event.clientY)) return;
      if (!this.contacts.size) {
        this.begin();
        this.surface.focus({ preventScroll: true });
      }
      const position = normalizePointer(event.clientX, event.clientY, this.rect());
      this.contacts.set(id, position);
      try {
        this.surface.setPointerCapture(id);
      } catch {
        /* Capture is unavailable in some embedded browsers. */
      }
      this.enqueue({ kind: 'start', id, position });
      return;
    }
    if (!this.contacts.has(id)) return;
    const previous = this.contacts.get(id)!;
    const position =
      event.type === 'lostpointercapture' || event.type === 'pointercancel'
        ? previous
        : normalizePointer(event.clientX, event.clientY, this.rect());
    const kind = event.type === 'pointermove' ? 'move' : event.type === 'pointerup' ? 'end' : 'cancel';
    if (kind === 'move') this.contacts.set(id, position);
    else this.contacts.delete(id);
    this.enqueue({ kind, id, position });
  }
}
