import type { ActionFrame, PcPointerControls, PointerControls } from '@ogm/contracts/input';

import { PcPointer, type PcPointerFrame } from './pc-pointer.js';
import { createPointerView, labelPointerSurface, paintPointerView } from './pointer-overlay-view.js';
import { arrows, mouseButtons, neutralPad, samplePointerGamepad } from './pointer-overlay-input.js';
import { PointerCursor, normalizePointer, type PointerPoint, type PointerRect } from './pointer-cursor.js';
import { PointerTouch, touchFrame } from './pointer-touch.js';

type PointerOverlayOptions = {
  layer: HTMLElement;
  window: Window;
  document: Document;
  rect(): PointerRect;
  coarse(): boolean;
  createButton(label: string, action?: string, onDisabled?: () => void): HTMLButtonElement;
  surface: string;
  rim: string;
  controls: PointerControls;
  touchEvents?: boolean;
  pc?: PcPointerControls;
  requestPause?: () => void;
  playerIndex: number;
  onFrame(frame: ActionFrame): void;
};

export class PointerOverlay {
  private readonly root: HTMLElement;
  private readonly surface: HTMLElement;
  private readonly arrow: HTMLElement;
  private readonly box: HTMLElement;
  private readonly trail: HTMLElement;
  private readonly buttons: HTMLElement;
  private readonly drag: HTMLButtonElement;
  private readonly legend: HTMLElement;
  private readonly pcLegend: HTMLElement;
  private readonly pc: PcPointer | undefined;
  private readonly cursor: PointerCursor;
  private readonly directTouch: PointerTouch | undefined;
  private readonly lifecycle: AbortController;
  private readonly observer: ResizeObserver | undefined;
  private enabled = false;
  private pcActive: boolean;
  private pcHintShown = false;
  private pcHintTimer: ReturnType<typeof setTimeout> | undefined;
  private pcPoint: PointerPoint | undefined;
  private pcMotion: PointerPoint = { x: 0, y: 0 };
  private pcButtons = 0;
  private tick = 0;
  private mouseId: number | undefined;
  private touch: { id: number; x: number; y: number } | undefined;
  private dragButtonSource: 'touch' | 'keyboard' | undefined;
  private pointing: PointerPoint | undefined;
  private pendingMotion: PointerEvent | undefined;
  private motionFrame: number | undefined;
  private pad = neutralPad;
  private padAt: number | undefined;
  private hintShown = false;
  private hintTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: PointerOverlayOptions) {
    const { document, layer, controls, playerIndex, onFrame } = options;
    this.lifecycle = new (document.defaultView?.AbortController ?? AbortController)();
    const view = createPointerView({
      document,
      layer,
      surface: options.surface,
      rim: options.rim,
      controls,
      createButton: options.createButton,
      signal: this.lifecycle.signal,
      enabled: () => this.enabled,
      flushMotion: () => this.flushMotion(),
      tap: (source, button) => this.cursor.tap(source, button),
      drag: (source) => this.toggleDrag(source, true),
      dragDisabled: () => {
        if (this.dragButtonSource && this.cursor.state.source === this.dragButtonSource && this.cursor.state.drag)
          this.cancel();
      },
      zoom: (source, direction) => this.cursor.zoom(source, direction),
    });
    this.root = view.root;
    this.surface = view.surface;
    this.arrow = view.arrow;
    this.box = view.box;
    this.trail = view.trail;
    this.buttons = view.buttons;
    this.drag = view.drag;
    this.legend = view.legend;
    this.pcLegend = view.pcLegend;
    const send = (frame: PcPointerFrame) => {
      this.directTouch?.flush();
      onFrame({ ...frame, tick: this.tick++ });
      this.paint();
    };
    this.cursor = new PointerCursor(controls, playerIndex, send);
    if (options.touchEvents)
      this.directTouch = new PointerTouch(
        this.surface,
        options.rect,
        () => this.enabled,
        () => {
          if (this.pcActive) {
            this.leavePc();
            this.paint();
          }
          if (this.cursor.state.source !== 'touch') this.cursor.cancel();
        },
        (touches) => onFrame(touchFrame(controls, this.cursor.state, playerIndex, this.tick++, touches)),
        this.lifecycle.signal,
      );
    this.pc = options.pc && new PcPointer(options.pc, controls, playerIndex, send);
    this.pcActive = Boolean(this.pc && !options.coarse());
    labelPointerSurface(this.surface, this.pcActive);
    this.listen();
    const Resize = document.defaultView?.ResizeObserver;
    this.observer = Resize ? new Resize(() => this.paint()) : undefined;
    this.observer?.observe(layer);
    this.setEnabled(false);
  }

  setSide(side: 'left' | 'right'): void {
    this.root.dataset.side = side;
  }

  setOnScreenControls(mode: 'auto' | 'show' | 'hide'): void {
    if (this.root.dataset.controls === mode) return;
    if (mode === 'hide' && (this.cursor.state.source === 'touch' || this.dragButtonSource)) this.cancel();
    this.root.dataset.controls = mode;
    this.paint();
  }

  setEnabled(enabled: boolean): void {
    const starting = enabled && !this.enabled;
    if (!enabled) this.cancel();
    this.enabled = enabled;
    this.root.hidden = !enabled;
    if (enabled && this.pcActive) {
      this.showPcHint();
      const { document, layer } = this.options;
      const focused = document.activeElement;
      const fromGame = focused?.localName === 'iframe' && focused.parentElement === layer.parentElement;
      if (starting && (fromGame || !focused || focused === document.body)) this.focus();
    }
    this.paint();
  }

  focus(): boolean {
    if (!this.enabled) return false;
    this.surface.focus({ preventScroll: true });
    return true;
  }

  requestPause(): void {
    if (this.enabled) this.options.requestPause?.();
  }

  acceptGamepad(frame: ActionFrame): void {
    if (frame.playerIndex !== this.options.playerIndex) return;
    if (frame.cancelPending) {
      if (this.cursor.state.source === 'gamepad') this.cancel();
      this.pad = neutralPad;
      this.padAt = undefined;
      return;
    }
    const { next, started, zoomed } = samplePointerGamepad(frame, this.options.controls, this.pad);
    const elapsed = this.padAt === undefined ? 16 : Math.max(0, Math.min(50, frame.tick - this.padAt));
    this.pad = next;
    this.padAt = frame.tick;
    if (!this.enabled || (this.cursor.state.source !== 'gamepad' && !started)) return;
    if (started) this.leavePc();
    const { position } = this.cursor.state;
    const { width, height } = this.options.rect();
    const applied = this.cursor.update('gamepad', {
      primary: next.primary,
      secondary: next.secondary,
      drag: next.drag,
      position: {
        x: position.x + (next.x * elapsed * 0.55) / Math.max(1, width),
        y: position.y + (next.y * elapsed * 0.55) / Math.max(1, height),
      },
    });
    if (!applied) return;
    if (!this.hintShown && started) {
      this.hintShown = true;
      this.hintTimer = setTimeout(() => {
        this.hintTimer = undefined;
        this.paint();
      }, 5000);
      this.paint();
    }
    if (zoomed) this.cursor.zoom('gamepad', next.zoom);
  }

  dispose(): void {
    this.cancel();
    this.lifecycle.abort();
    this.observer?.disconnect();
    if (this.hintTimer) clearTimeout(this.hintTimer);
    if (this.pcHintTimer) clearTimeout(this.pcHintTimer);
    this.root.remove();
  }

  private listen(): void {
    const { signal } = this.lifecycle;
    const { window, document } = this.options;
    this.surface.addEventListener('contextmenu', (event) => event.preventDefault(), { signal });
    this.surface.addEventListener('pointerdown', this.pointerDown, { signal });
    this.surface.addEventListener('pointermove', this.queueMotion, { signal });
    this.surface.addEventListener('pointerup', this.pointerUp, { signal });
    this.surface.addEventListener('pointercancel', this.captureLost, { signal });
    this.surface.addEventListener('lostpointercapture', this.captureLost, { signal });
    this.surface.addEventListener('mousedown', this.mouseEdge, { signal });
    this.surface.addEventListener('mouseup', this.mouseEdge, { signal });
    this.surface.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        if (this.pcActive) return;
        this.flushMotion();
        this.cursor.update('pointer', { position: this.point(event) });
        this.cursor.zoom('pointer', -event.deltaY);
      },
      { passive: false, signal },
    );
    this.root.addEventListener('keydown', this.keyDown, { signal });
    this.surface.addEventListener('keyup', this.keyUp, { signal });
    this.surface.addEventListener(
      'blur',
      () => {
        if (this.pcActive || this.mouseId !== undefined || this.cursor.state.source === 'keyboard') this.cancel();
      },
      { signal },
    );
    window.addEventListener('blur', this.cancel, { signal });
    window.addEventListener('orientationchange', this.cancel, { signal });
    window.addEventListener('resize', () => this.paint(), { signal });
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) this.cancel();
      },
      { signal },
    );
  }

  private point(event: MouseEvent): PointerPoint {
    return normalizePointer(event.clientX, event.clientY, this.options.rect());
  }
  private showPcHint(): void {
    if (this.pcHintShown) return;
    this.pcHintShown = true;
    this.pcHintTimer = setTimeout(() => {
      this.pcHintTimer = undefined;
      this.paint();
    }, 5000);
  }

  private enterPc(): boolean {
    if (!this.pc || this.options.coarse()) return false;
    if (this.pcActive) return true;
    const { primary, secondary, drag } = this.cursor.state;
    if (primary || secondary || drag || this.touch) return false;
    this.clearMotion();
    this.pcActive = true;
    this.cursor.cancel();
    labelPointerSurface(this.surface, this.pcActive);
    this.showPcHint();
    this.paint();
    return true;
  }
  private leavePc(): void {
    if (!this.pcActive) return;
    this.pcActive = false;
    this.clearMotion();
    this.releaseMouse();
    this.pcPoint = undefined;
    this.pcButtons = 0;
    this.pc?.cancel();
    labelPointerSurface(this.surface, this.pcActive);
  }
  private releaseMouse(): void {
    const id = this.mouseId;
    this.mouseId = undefined;
    if (id !== undefined && this.surface.hasPointerCapture?.(id)) this.surface.releasePointerCapture(id);
  }
  private pointerDown = (event: PointerEvent) => {
    if (!this.enabled || this.touch || this.mouseId !== undefined) return;
    this.flushMotion();
    if (event.pointerType === 'touch') {
      event.preventDefault();
      this.leavePc();
      if (!this.cursor.update('touch', {})) return;
      this.touch = { id: event.pointerId, x: event.clientX, y: event.clientY };
      this.pointing = this.point(event);
    } else if (event.button === 0 || event.button === 2) {
      if (event.pointerType === 'mouse' && this.enterPc()) {
        this.mouseId = event.pointerId;
        this.pcPoint = { x: event.clientX, y: event.clientY };
        this.pcButtons = event.buttons & 3;
        this.pc?.mouse(this.pcButtons);
      } else {
        event.preventDefault();
        this.leavePc();
        const applied = this.cursor.update('pointer', {
          position: this.point(event),
          primary: !!(event.buttons & 1),
          secondary: !!(event.buttons & 2),
        });
        if (!applied) return;
        this.mouseId = event.pointerId;
      }
    } else return;
    this.surface.focus({ preventScroll: true });
    try {
      this.surface.setPointerCapture(event.pointerId);
    } catch {
      /* The embedded browser may lack capture. */
    }
    this.paint();
  };

  // Pointer events start at the first button and end at the last. Mouse edges
  // report additional buttons on the same captured pointer, even at rest.
  private mouseEdge = (event: MouseEvent) => {
    if (this.mouseId === undefined) return;
    if (this.pcActive) return this.updatePcButtons(event.buttons & 3);
    this.flushMotion();
    this.cursor.update('pointer', mouseButtons(event.buttons, this.cursor.state.drag));
  };

  private updatePcButtons(buttons: number): void {
    if (buttons === this.pcButtons) return;
    this.flushMotion();
    this.pcButtons = buttons;
    this.pc?.mouse(buttons);
  }
  private queueMotion = (event: PointerEvent) => {
    if (!this.enabled) return;
    if (this.touch ? event.pointerId !== this.touch.id : event.pointerType === 'touch') return;
    if (this.mouseId !== undefined && event.pointerId !== this.mouseId) return;
    if (event.pointerType === 'mouse' && this.enterPc()) {
      const next = { x: event.clientX, y: event.clientY };
      const last = this.pcPoint ?? next;
      this.pcPoint = next;
      this.updatePcButtons(this.mouseId === event.pointerId ? event.buttons & 3 : 0);
      this.pcMotion = { x: this.pcMotion.x + next.x - last.x, y: this.pcMotion.y + next.y - last.y };
      this.motionFrame ??= this.options.window.requestAnimationFrame(this.flushMotion);
      return;
    }
    if (this.mouseId === event.pointerId) {
      const { primary, secondary } = this.cursor.state;
      const currentButtons = Number(primary) | (secondary ? 2 : 0);
      if ((event.buttons & 3) !== currentButtons) {
        this.flushMotion();
        this.pointerMove(event);
        return;
      }
    }
    this.pendingMotion = event;
    this.motionFrame ??= this.options.window.requestAnimationFrame(this.flushMotion);
  };

  private flushMotion = () => {
    const event = this.pendingMotion;
    const look = this.pcMotion;
    this.clearMotion();
    if (this.pcActive && (look.x !== 0 || look.y !== 0)) this.pc?.mouse(this.pcButtons, look);
    if (event) this.pointerMove(event);
  };

  private clearMotion(): void {
    if (this.motionFrame !== undefined) this.options.window.cancelAnimationFrame(this.motionFrame);
    this.motionFrame = undefined;
    this.pendingMotion = undefined;
    this.pcMotion = { x: 0, y: 0 };
  }
  private pointerMove = (event: PointerEvent) => {
    if (!this.enabled) return;
    if (this.touch?.id === event.pointerId) {
      this.cursor.moveBy('touch', event.clientX - this.touch.x, event.clientY - this.touch.y, this.options.rect());
      this.touch = { id: event.pointerId, x: event.clientX, y: event.clientY };
      return;
    }
    if (this.touch || event.pointerType === 'touch') return;
    const held = this.mouseId === event.pointerId;
    const primary = held && !!(event.buttons & 1);
    this.cursor.update('pointer', {
      position: this.point(event),
      primary,
      secondary: held && !!(event.buttons & 2),
      drag: primary,
    });
  };

  private pointerUp = (event: PointerEvent) => {
    this.flushMotion();
    if (this.pcActive && this.mouseId === event.pointerId) {
      this.pcButtons = event.buttons & 3;
      if (!this.pcButtons) this.releaseMouse();
      this.pc?.mouse(this.pcButtons);
    } else if (this.touch?.id === event.pointerId) {
      this.pointerMove(event);
      this.touch = undefined;
      this.pointing = undefined;
      this.paint();
    } else if (this.mouseId === event.pointerId) {
      const buttons = mouseButtons(event.buttons, this.cursor.state.drag);
      if (!buttons.primary && !buttons.secondary) this.mouseId = undefined;
      this.cursor.update('pointer', { position: this.point(event), ...buttons });
    }
  };

  private captureLost = (event: PointerEvent) => {
    if (this.touch?.id === event.pointerId || this.mouseId === event.pointerId) this.cancel();
  };
  private toggleDrag(source: 'touch' | 'keyboard', fromButton = false): void {
    const { source: activeSource, drag: dragging } = this.cursor.state;
    const drag = activeSource !== source || !dragging;
    if (this.cursor.update(source, { drag })) this.dragButtonSource = fromButton && drag ? source : undefined;
  }
  private keyDown = (event: KeyboardEvent) => {
    if (!this.enabled || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.code === 'Escape' && this.options.requestPause) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) this.requestPause();
      return;
    }
    if (event.target !== this.surface) return;
    const pcWalkKey = event.code in arrows && event.code.startsWith('Key');
    if (this.pc && pcWalkKey && event.repeat && !this.options.coarse()) {
      event.preventDefault();
      return;
    }
    this.flushMotion();
    if ((this.pcActive || (pcWalkKey && this.enterPc())) && this.pc) {
      if (this.pc.key(event.code, true)) event.preventDefault();
      return;
    }
    const move = arrows[event.code];
    if (move) this.cursor.moveBy('keyboard', move[0] * 18, move[1] * 18, this.options.rect());
    else if (event.code === 'Enter' || event.code === 'Space') {
      if (!event.repeat) this.cursor.update('keyboard', { primary: true });
    } else if (event.code === 'KeyQ' || event.code === 'ContextMenu') {
      if (!event.repeat) this.cursor.update('keyboard', { secondary: true });
    } else if (event.code === 'KeyF') {
      if (!event.repeat) this.toggleDrag('keyboard');
    } else if (event.code === 'Equal' || event.code === 'NumpadAdd') this.cursor.zoom('keyboard', 1);
    else if (event.code === 'Minus' || event.code === 'NumpadSubtract') this.cursor.zoom('keyboard', -1);
    else return;
    event.preventDefault();
  };

  private keyUp = (event: KeyboardEvent) => {
    if (this.pcActive) {
      if (this.pc?.key(event.code, false)) event.preventDefault();
      return;
    }
    if (this.cursor.state.source !== 'keyboard') return;
    if (event.code === 'Enter' || event.code === 'Space') this.cursor.update('keyboard', { primary: false });
    if (event.code === 'KeyQ' || event.code === 'ContextMenu') this.cursor.update('keyboard', { secondary: false });
  };

  private cancel = () => {
    this.directTouch?.cancel();
    this.clearMotion();
    this.releaseMouse();
    this.touch = undefined;
    this.dragButtonSource = undefined;
    this.pointing = undefined;
    this.pcPoint = undefined;
    this.pcButtons = 0;
    this.pc?.cancel();
    this.cursor.cancel();
    this.paint();
  };

  private paint(): void {
    paintPointerView(
      {
        root: this.root,
        surface: this.surface,
        arrow: this.arrow,
        box: this.box,
        trail: this.trail,
        buttons: this.buttons,
        drag: this.drag,
        legend: this.legend,
        pcLegend: this.pcLegend,
      },
      this.options.rect(),
      this.cursor.state,
      this.pointing,
      this.pcActive,
      this.options.coarse(),
      Boolean(this.hintTimer),
      Boolean(this.pcHintTimer),
    );
  }
}
