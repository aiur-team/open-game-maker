import { readControllerLayout, type ControllerLayout } from '@ogm/contracts/controller';
import type { GameManifest, PlayerSettings } from '@ogm/contracts/game';
import type {
  ActionFrame,
  ActionValue,
  ControlsLayout,
  PcPointerControls,
  PointerControls,
  RigInputMapping,
} from '@ogm/contracts/input';

import { actionIcon, actionLabel, iconForWords, TOUCH_ICON_SVG } from '@ogm/contracts/touch-icons';

import { ControlAreas } from './control-areas.js';
import { isActive, neutralActions } from './gamepad-internals.js';
import { diamondPlaces, observeRaisedRow, pinBottomCentre, placeInDiamond } from './overlay-appearance.js';
import { createDpad } from './overlay-dpad.js';
import type { PointerRect } from './pointer-cursor.js';
import { PointerOverlay } from './pointer-overlay.js';
import { mountPointerOverlay } from './pointer-overlay-host.js';
import { OverlayModality, takesMouse, watchTouch } from './overlay-modality.js';
import { ControllerPlacement } from './overlay-placement.js';
import { stickPointers } from './stick-pointers.js';
import * as style from './overlay-style.js';
import { TouchSurface } from './touch-surface.js';

export { actionIcon, actionLabel };

type TouchMode = RigInputMapping['touch'];

/* The overlay's one look: a dark glass disc, a light rim, and dark ink on the light nub or a count badge. */
const SURFACE = 'rgba(0, 0, 0, 0.35)';
const RIM = 'rgba(255, 255, 255, 0.6)';
const INK = 'rgba(0, 0, 0, 0.7)';

function createHostButton(document: Document, label: string): HTMLButtonElement {
  const button = document.createElement('button');
  style.styleHostButton(button, label, SURFACE, RIM);
  return button;
}
export interface TouchOverlayOptions {
  layer: HTMLElement;
  inputs: GameManifest['inputs'];
  touch: TouchMode;
  playerIndex: number;
  onFrame: (frame: ActionFrame) => void;
  now?: () => number;
  coarsePointer?: () => boolean;
  pointerRect?: () => PointerRect;
  onPointerPauseRequest?: () => void;
  onTouchInput?: () => void;
  window?: Window;
  document?: Document;
}

export class TouchOverlay {
  private readonly now: () => number;
  private readonly coarsePointer: () => boolean;
  private readonly hostWindow: Window;
  private readonly hostDocument: Document;
  readonly modality: OverlayModality;
  private readonly stopTouch: () => void;
  private readonly actions: Record<string, ActionValue> = {};
  private inputs: GameManifest['inputs'];
  private readonly placement: ControllerPlacement;
  private touch: TouchMode;
  private enabled = true;
  private touchSide: 'left' | 'right' = 'right';
  private onScreenControls: 'auto' | 'show' | 'hide' = 'auto';
  private layout: ControlsLayout = 'gameplay';
  private loading = false;
  private pointerPaused = false;
  private outsideMenu: HTMLElement[] = [];
  private keepaliveTimer: ReturnType<typeof setInterval> | undefined;
  private lastDownTap: number | undefined;
  private buttonResets: (() => void)[] = [];
  private readonly heldButtons = new Set<string>();
  private badges: Readonly<Record<string, number>> = {};
  private disabledButtons: Readonly<Record<string, boolean>> = {};
  private buttonViews: (() => void)[] = [];
  private clusterObserver: ResizeObserver | undefined;
  private shortcutDrop: string | undefined;
  /** Where each button a finger had just used stood before the last change of set, while a quick tap could still be meant for it. */
  private formerPlaces: { action: string; box: DOMRect }[] = [];
  private formerUntil = 0;
  /** When each button was last pressed or let go. */
  private readonly touchedAt = new Map<string, number>();
  private pointer: PointerOverlay | undefined;
  private readonly touches: TouchSurface;
  private readonly areas: ControlAreas;

  constructor(private readonly options: TouchOverlayOptions) {
    this.inputs = options.inputs;
    /* Which touches the game gets from the host; a pointer set has a touch surface of its own. */
    const hostTouches = () => this.inputs.controls?.[this.layout]?.touchEvents === true;
    this.areas = new ControlAreas(options.layer, () => !this.pointer && !style.underBar(options.layer), hostTouches);
    const redraw = (game: GameManifest['inputs']) => this.setInputs(game, this.touch);
    this.placement = new ControllerPlacement(options.layer, options.inputs, redraw, INK);
    this.touch = options.touch;
    this.now = options.now ?? (() => performance.now());
    this.hostWindow = options.window ?? window;
    this.hostDocument = options.document ?? document;
    this.coarsePointer =
      options.coarsePointer ?? (() => this.hostWindow.matchMedia?.('(pointer: coarse)').matches ?? false);
    const refresh = () => this.refreshVisibility();
    this.modality = new OverlayModality(this.now, this.coarsePointer, () => this.deactivate(true), refresh);
    this.touches = new TouchSurface(options, this, (contacts) => this.emit(false, contacts));
    if (!this.hostDocument.getElementById('ogm-touch-landscape-style')) {
      const styleElement = this.hostDocument.createElement('style');
      styleElement.id = 'ogm-touch-landscape-style';
      styleElement.textContent = style.LANDSCAPE_CSS;
      this.hostDocument.head.append(styleElement);
    }
    style.placeLayer(options.layer, this.layout);
    this.hostWindow.addEventListener('keydown', this.onKeydown);
    this.hostDocument.addEventListener('gesturestart', this.preventGesture, { passive: false });
    this.stopTouch = watchTouch(this.hostDocument, options.layer, this);
    this.render();
  }

  setInputs(inputs: GameManifest['inputs'], touch: TouchMode): void {
    this.deactivate(true);
    this.inputs = this.placement.inputs(inputs);
    if (takesMouse(this.inputs)) this.modality.forgetMouse();
    this.touch = touch;
    for (const action of Object.keys(this.actions)) delete this.actions[action];
    this.render();
  }

  /** A controller layout from the editor: its set replaces the gameplay set and its places pin controls anywhere. */
  setControllerLayout(layout: ControllerLayout | undefined): void {
    if (this.placement.set(layout)) this.setInputs(this.placement.gameInputs, this.touch);
  }

  /** The player's control settings, applied here; the rest go on to the game, which never sees the layout. */
  applySettings({ controllerLayout, ...settings }: PlayerSettings): PlayerSettings {
    this.setTouchSide(settings.touchSide ?? 'right');
    this.setOnScreenControls(settings.onScreenControls ?? 'auto');
    this.setControllerLayout(readControllerLayout(controllerLayout));
    return settings;
  }

  setTouchSide(side: 'left' | 'right'): void {
    if (this.touchSide === side) return;
    this.deactivate(true);
    this.touchSide = side;
    this.render();
  }

  setOnScreenControls(mode: 'auto' | 'show' | 'hide'): void {
    if (mode === this.onScreenControls) return;
    if (mode === 'hide') this.deactivate(true);
    this.onScreenControls = mode;
    this.refreshVisibility();
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled && !enabled) this.deactivate(true);
    this.enabled = enabled;
    this.refreshVisibility();
  }

  /** The game's choice for its current screen; `menu` keeps only what a menu reads, in the same places. */
  setLayout(layout: ControlsLayout): void {
    if (layout === this.layout) return;
    const now = this.now();
    this.formerPlaces = [...this.options.layer.querySelectorAll<HTMLElement>('[data-action]')]
      .filter((button) => now - (this.touchedAt.get(button.dataset.action!) ?? -Infinity) <= style.SWAP_GUARD_MS)
      .filter((button) => this.shown(button))
      .map((button) => ({ action: button.dataset.action!, box: button.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && box.height > 0);
    this.formerUntil = now + style.SWAP_GUARD_MS;
    this.deactivate(true);
    const menuChanged = (this.layout === 'menu') !== (layout === 'menu');
    style.placeLayer(this.options.layer, (this.layout = layout));
    /* Whether the stick floats depends on `menu`, so entering or leaving it re-renders even without declared sets. */
    if (this.inputs.controls || this.inputs.touchGroups || menuChanged) this.render();
    else {
      style.applyLayout(this.outsideMenu, this.layout);
      this.refreshVisibility();
    }
  }

  /** Replace the count and availability of the named touch buttons together. */
  setButtonState({
    badges = {},
    disabled = {},
  }: {
    badges?: Readonly<Record<string, number>>;
    disabled?: Readonly<Record<string, boolean>>;
  } = {}): void {
    this.badges = badges;
    this.disabledButtons = disabled;
    for (const refresh of this.buttonViews) refresh();
  }

  /** Update counts without changing explicit button availability. */
  setBadges(badges: Readonly<Record<string, number>> = {}): void {
    this.setButtonState({ badges, disabled: this.disabledButtons });
  }

  /** Hidden while the game has not drawn its first frame. */
  setLoading(loading: boolean): void {
    if (loading) this.deactivate(true);
    this.loading = loading;
    this.refreshVisibility();
  }

  setPointerPaused(paused: boolean): void {
    this.pointerPaused = paused;
    if (this.pointer) this.refreshVisibility();
  }

  requestPointerPause(): void {
    this.pointer?.requestPause();
  }

  focusPointer(): boolean {
    return this.pointer?.focus() ?? false;
  }

  noteTouchInput(): void {
    this.options.onTouchInput?.();
    this.modality.noteTouch();
  }

  /** A mouse press in the play area brings the controls up, unless the game takes the mouse (#4537, #4546). */
  noteMouseInput(): void {
    if (takesMouse(this.inputs) || this.coarsePointer()) this.noteKeyboardInput();
    else this.modality.noteMouse();
  }

  noteGamepadInput(at = this.now(), fresh = true): void {
    this.modality.noteOther(at, fresh, !this.pointer, 'gamepad');
  }

  noteKeyboardInput(at = this.now(), event?: Event): void {
    this.modality.noteKey(at, !this.pointer, event);
  }

  acceptPointerGamepad(frame: ActionFrame, pad = 0): boolean {
    if (!this.pointer) return false;
    if (frame.playerIndex === pad) this.pointer.acceptGamepad({ ...frame, playerIndex: this.options.playerIndex });
    return true;
  }

  dispose(): void {
    this.pointer?.dispose();
    this.deactivate(false);
    this.touches.dispose();
    this.areas.dispose();
    this.clusterObserver?.disconnect();
    this.hostWindow.removeEventListener('keydown', this.onKeydown);
    this.hostDocument.removeEventListener('gesturestart', this.preventGesture);
    this.stopTouch();
    this.placement.dispose();
    this.modality.dispose();
    if (this.keepaliveTimer) clearInterval(this.keepaliveTimer);
    this.options.layer.replaceChildren();
  }

  private render(): void {
    const layer = this.options.layer;
    this.resetControls();
    const controls = this.inputs.controls;
    const selected = controls && Object.hasOwn(controls, this.layout) ? controls[this.layout] : undefined;
    if (selected?.kind === 'pointer' && selected.pointer) return this.renderPointer(selected.pointer, selected);
    if (this.inputs.controls && !selected) return this.refreshVisibility();
    const entries = Object.entries(this.inputs.actions);
    if (!selected && this.touch === 'tap') return this.refreshVisibility();
    const touchGroups = !controls && this.layout === 'gameplay' ? this.inputs.touchGroups : undefined;
    /* A tap set whose buttons name a side lines them up at the edges like touch groups (#1749). */
    const sided =
      selected?.layout === 'tap' && selected.buttons.some((button) => button.side) ? selected.buttons : undefined;
    if (touchGroups || sided) {
      const left = sided?.filter((button) => button.side === 'left').length ?? 0;
      const size = sided && style.rowSize(left, sided.length - left);
      for (const side of ['left', 'right'] as const) {
        const group = (
          sided
            ? sided
                .filter((button) => (button.side ?? 'right') === side)
                .map((button) => [button.action, button] as const)
            : (touchGroups?.[side] ?? []).map((action) => [action, undefined] as const)
        ).filter(([action]) => this.inputs.actions[action] === 'button');
        group.forEach(([action, declaration], index) => {
          const button = this.createButton(action, 0, style.EDGE, 2, declaration);
          const physicalSide = this.touchSide === 'left' ? (side === 'left' ? 'right' : 'left') : side;
          style.placeInRow(button, physicalSide, index, sided ? group.length : 2, size);
          layer.append(button);
        });
      }
      return this.refreshVisibility();
    }
    const sticks = selected
      ? [selected.stick, ...(selected.layout === 'two-stick' ? [selected.secondStick] : [])].filter(
          (action): action is string => !!action && this.inputs.actions[action] === 'stick',
        )
      : entries
          .filter(([, kind]) => kind === 'stick')
          .slice(0, this.touch === 'two-stick' ? 2 : 1)
          .map(([action]) => action);
    const floatingZones: { width: number; height: number }[] = [];
    if (selected?.layout !== 'tap')
      sticks.forEach((action, index) => {
        if (selected?.layout === 'dpad') return layer.append(this.createDpad(action));
        /* A menu's own buttons may sit in the corner the zone would cover; there the stick only moves focus. */
        const floating =
          this.layout !== 'menu' &&
          (index === 0 ? (selected?.stickMode ?? 'floating') === 'floating' : selected?.secondStickMode === 'floating');
        const zone = index === 0 ? selected?.stickZone : selected?.secondStickZone;
        if (floating) floatingZones.push(zone ?? { width: 0.5, height: 0.5 });
        const tap = index === 1 && selected?.secondStickTap;
        const stick = this.createStick(
          action,
          index,
          floating ? (zone ?? { width: 0.5, height: 0.5 }) : undefined,
          floating && tap && this.inputs.actions[tap] === 'button' ? tap : undefined,
        );
        if (!selected && index > 0) this.outsideMenu.push(stick);
        layer.append(stick);
      });
    const buttons = selected
      ? selected.buttons
          .filter((button) => this.inputs.actions[button.action] === 'button')
          .map((button) => [button.action, button] as const)
      : entries
          .filter(([, kind]) => kind === 'button')
          .slice(0, 5)
          .map(([action]) => [action, undefined] as const);
    const aboveStick =
      (selected?.layout === 'two-stick' || (!selected && this.touch === 'two-stick')) && sticks.length > 1;
    /* Both mid buttons clear the tallest floating zone, with CSS limiting that zone below the shell's top controls. */
    const midFloor = Math.max(0, ...floatingZones.map((zone) => zone.height));
    const base = style.EDGE + (aboveStick ? style.STICK_SIZE + 12 : 0);
    const columns = aboveStick ? 3 : 2;
    const midOnClusterSide = buttons.some(([, button]) => button?.position === 'mid-right');
    const raisedRow: HTMLElement[] = [];
    let clusterMid: HTMLElement | undefined;
    /* Mid buttons leave the cluster without a gap: the next button takes the primary slot. */
    let midsBefore = 0;
    const diamond = diamondPlaces(buttons, selected);
    buttons.forEach(([action, declaration], declared) => {
      const mid = declaration?.position === 'mid-left' || declaration?.position === 'mid-right';
      const index = declared - midsBefore;
      if (mid) midsBefore += 1;
      /* A mid-right button mirrors with the cluster. Leave the outer slot in the raised second row clear. */
      const slot = aboveStick && midOnClusterSide && index === columns ? index + 1 : index;
      const button = this.createButton(action, slot, base, columns, declaration);
      if (declaration?.position === 'bottom-center') return layer.append(pinBottomCentre(button));
      if (mid) {
        /* Inside the safe insets at its edge, mirrored with the rest of the controls for left hands. */
        layer.setAttribute('data-ogm-mid-controls', '');
        if (declaration?.position === 'mid-right') clusterMid = button;
        const named = declaration?.position === 'mid-left' ? 'left' : 'right';
        const side = this.touchSide === 'left' ? (named === 'left' ? 'right' : 'left') : named;
        delete button.dataset.ogmSafeSide;
        button.dataset.side = side;
        button.dataset.ogmMid = side;
        button.style.setProperty('--ogm-mid-floor', `${midFloor * 100}%`);
        Object.assign(button.style, {
          left: side === 'left' ? `${style.EDGE}px` : 'auto',
          right: side === 'right' ? `${style.EDGE}px` : 'auto',
          bottom: '',
          width: `${style.MID_SIZE}px`,
          height: `${style.MID_SIZE}px`,
        });
        const icon = button.querySelector<HTMLElement>('[data-icon]')!;
        icon.style.width = icon.style.height = `${style.MID_SIZE / 2}px`;
        layer.append(button);
        return;
      }
      if (diamond) placeInDiamond(button, diamond.shift()!, base, this.touchSide, layer);
      else if (!aboveStick) button.dataset.ogmCompactButton = '';
      else if (midOnClusterSide && index < columns) raisedRow[index] = button;
      if (!selected && !style.MENU_BUTTONS.includes(index)) this.outsideMenu.push(button);
      layer.append(button);
    });
    style.applyLayout(this.outsideMenu, this.layout);
    this.refreshVisibility();
    this.clusterObserver = observeRaisedRow(raisedRow, clusterMid, this.options.layer, this.touchSide);
  }

  private resetControls(): void {
    const layer = this.options.layer;
    this.pointer?.dispose();
    this.pointer = undefined;
    this.clusterObserver?.disconnect();
    this.clusterObserver = undefined;
    layer.replaceChildren();
    layer.removeAttribute('data-ogm-mid-controls');
    this.buttonResets = [];
    this.buttonViews = [];
    this.outsideMenu = [];
  }

  private renderPointer(controls: PointerControls, set: { pc?: PcPointerControls; touchEvents?: boolean }): void {
    this.pointer = mountPointerOverlay(this.options, controls, set, {
      window: this.hostWindow,
      coarse: this.coarsePointer,
      surface: SURFACE,
      rim: RIM,
      createButton: (label) => createHostButton(this.hostDocument, label),
      track: (button, action, label, onDisabled) => this.trackButtonState(button, action, label, onDisabled),
    });
    this.pointer.setSide(this.touchSide);
    this.refreshVisibility();
  }

  private createStick(
    action: string,
    index: number,
    zone?: { width: number; height: number },
    tap?: string,
  ): HTMLElement {
    const stick = this.hostDocument.createElement('div');
    const side = (index === 0) === (this.touchSide === 'right') ? 'left' : 'right';
    stick.dataset.ogmSafeSide = side;
    stick.dataset.stick = action;
    stick.setAttribute('role', 'button');
    stick.setAttribute('aria-label', actionLabel(action));
    Object.assign(stick.style, {
      position: 'absolute',
      left: side === 'left' ? `${style.EDGE}px` : 'auto',
      right: side === 'right' ? `${style.EDGE}px` : 'auto',
      bottom: `${style.EDGE}px`,
      width: `${style.STICK_SIZE}px`,
      height: `${style.STICK_SIZE}px`,
      borderRadius: '50%',
      background: SURFACE,
      border: `1px solid ${RIM}`,
      pointerEvents: 'auto',
      touchAction: 'none',
      ...(zone ? { opacity: style.STICK_REST_OPACITY, transition: 'opacity 150ms' } : {}),
    });
    const nub = this.hostDocument.createElement('span');
    nub.style.display = 'grid';
    nub.style.width = `${style.STICK_NUB_SIZE}px`;
    nub.style.height = `${style.STICK_NUB_SIZE}px`;
    nub.style.margin = `calc((100% - ${style.STICK_NUB_SIZE}px) / 2)`;
    nub.style.borderRadius = '50%';
    nub.style.background = RIM;
    if (tap) style.addStickIcon(this.hostDocument, nub, actionIcon(tap, this.inputs.icons), INK);
    stick.append(nub);
    let pointerId: number | undefined;
    let startX = 0;
    let startY = 0;
    let downAt = 0;
    let travel = 0;
    let tapTimer: ReturnType<typeof setTimeout> | undefined;
    let holdTimer: ReturnType<typeof setTimeout> | undefined;
    let holding = false;
    const endHold = () => {
      if (holdTimer) clearTimeout(holdTimer);
      holdTimer = undefined;
      if (!holding || !tap) return;
      holding = false;
      /* An on-screen button for the same action may still be held. */
      this.actions[tap] = this.heldButtons.has(tap);
    };
    /* Where a tap stick was last anchored, kept for the anchor hold period after the thumb lifts. */
    let anchor: { x: number; y: number; until: number } | undefined;
    let anchorTimer: ReturnType<typeof setTimeout> | undefined;
    const rest = () => {
      anchor = undefined;
      if (anchorTimer) clearTimeout(anchorTimer);
      anchorTimer = undefined;
      stick.style.translate = '';
      stick.style.opacity = style.STICK_REST_OPACITY;
    };
    const move = (event: PointerEvent) => {
      let x = event.clientX - startX;
      let y = event.clientY - startY;
      const magnitude = Math.hypot(x, y);
      travel = Math.max(travel, magnitude);
      if (magnitude > style.STICK_TRAVEL) {
        x *= style.STICK_TRAVEL / magnitude;
        y *= style.STICK_TRAVEL / magnitude;
      }
      /* A tap stick aims only once the thumb has moved past a tap's travel, so a tap's wobble never turns the hero. */
      const aiming = !tap || travel > style.TAP_TRAVEL;
      /* A drag before the hold starts is an aim, never a held press. */
      if (aiming && !holding && holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = undefined;
      }
      this.actions[action] = aiming ? { x: x / style.STICK_TRAVEL, y: y / style.STICK_TRAVEL } : { x: 0, y: 0 };
      nub.style.transform = `translate(${x}px, ${y}px)`;
      this.touches.pace(() => this.emit());
    };
    this.buttonResets.push(() => {
      pointerId = undefined;
      listen.clear();
      if (tapTimer) clearTimeout(tapTimer);
      tapTimer = undefined;
      endHold();
      nub.style.transform = '';
      if (zone) rest();
    });
    const start = (event: PointerEvent, target: HTMLElement) => {
      if (!this.shown(stick)) return;
      pointerId = event.pointerId;
      startX = event.clientX;
      startY = event.clientY;
      downAt = this.now();
      travel = 0;
      if (zone) {
        /* A tap stick still held near this touch stays where it is, so it never jumps out from under the thumb. */
        const keep =
          anchor !== undefined &&
          downAt <= anchor.until &&
          Math.hypot(startX - anchor.x, startY - anchor.y) <= style.ANCHOR_REACH;
        if (anchorTimer) clearTimeout(anchorTimer);
        anchorTimer = undefined;
        if (!keep) {
          /* Re-centre under the thumb with `translate`, which leaves the safe-area `transform` and the rest box alone. */
          stick.style.translate = '';
          const box = stick.getBoundingClientRect();
          /* The resting disc can catch a touch above a capped zone on a short screen. Measure its input from the thumb. */
          const mid =
            target === stick ? this.options.layer.querySelector<HTMLElement>(`[data-ogm-mid="${side}"]`) : null;
          const anchorY = mid
            ? Math.max(startY, mid.getBoundingClientRect().bottom + style.MID_STICK_CLEARANCE)
            : startY;
          stick.style.translate = `${startX - box.left - box.width / 2}px ${anchorY - box.top - box.height / 2}px`;
          anchor = { x: startX, y: anchorY, until: 0 };
        }
        stick.style.opacity = '1';
      }
      try {
        target.setPointerCapture(pointerId);
      } catch {
        // Some embedded browsers expose PointerEvent without pointer capture.
      }
      this.actions[action] = { x: 0, y: 0 };
      if (tap) {
        endHold();
        holdTimer = setTimeout(() => {
          holdTimer = undefined;
          if (pointerId === undefined || travel > style.TAP_TRAVEL) return;
          holding = true;
          this.actions[tap] = true;
          this.emit();
        }, style.TAP_MS);
      }
      this.startKeepalive();
      this.emit();
    };
    const release = (event: PointerEvent) => {
      pointerId = undefined;
      this.actions[action] = { x: 0, y: 0 };
      const held = holding;
      endHold();
      nub.style.transform = '';
      if (zone && tap && anchor) {
        anchor.until = this.now() + style.ANCHOR_HOLD_MS;
        stick.style.opacity = style.STICK_HELD_OPACITY;
        if (anchorTimer) clearTimeout(anchorTimer);
        anchorTimer = setTimeout(rest, style.ANCHOR_HOLD_MS);
      } else if (zone) rest();
      /* A flick can land its whole travel on the pointerup with no pointermove before it. */
      if (event.type === 'pointerup')
        travel = Math.max(travel, Math.hypot(event.clientX - startX, event.clientY - startY));
      const tapped = event.type === 'pointerup' && travel <= style.TAP_TRAVEL && this.now() - downAt <= style.TAP_MS;
      if (tapped && !tap && !this.areas.own(event)) this.touches.tap(event);
      if (tapped && tap && !held) {
        if (tapTimer) clearTimeout(tapTimer);
        this.actions[tap] = true;
        tapTimer = setTimeout(() => {
          tapTimer = undefined;
          /* An on-screen button for the same action may still be held. */
          this.actions[tap] = this.heldButtons.has(tap);
          this.emit();
          this.stopKeepaliveIfIdle();
        }, style.TAP_PULSE_MS);
      }
      this.emit();
      this.stopKeepaliveIfIdle();
    };
    const listen = stickPointers({
      zone: Boolean(zone),
      steering: () => pointerId,
      now: () => this.now(),
      tapped: (event) => !this.areas.own(event) && this.touches.tap(event),
      start,
      /* A layout change hides the stick under a thumb that keeps dragging; it must not steer anything. */
      move: (event) => this.shown(stick) && move(event),
      release,
    });
    listen(stick);
    if (!zone) return stick;
    /* Behind the stick and every button, so a button in the zone still takes its touch first. */
    const area = style.createStickZone(this.hostDocument, action, side, zone);
    listen(area);
    this.options.layer.prepend(area);
    return stick;
  }

  private createDpad(action: string): HTMLElement {
    const { pad, reset } = createDpad({
      document: this.hostDocument,
      action,
      label: actionLabel(action),
      side: this.touchSide === 'left' ? 'right' : 'left',
      surface: SURFACE,
      rim: RIM,
      createButton: (label) => createHostButton(this.hostDocument, label),
      shown: (element) => this.shown(element),
      onDirection: (value) => {
        this.actions[action] = value;
        this.startKeepalive();
        this.emit();
        this.stopKeepaliveIfIdle();
      },
    });
    this.buttonResets.push(reset);
    return pad;
  }

  private createButton(
    action: string,
    index: number,
    base: number,
    columns: number,
    declaration?: NonNullable<GameManifest['inputs']['controls']>[string]['buttons'][number],
  ): HTMLButtonElement {
    const label = declaration?.label ?? actionLabel(action);
    const button = createHostButton(this.hostDocument, label);
    button.dataset.action = action;
    if (declaration) {
      button.dataset.behavior = declaration.behavior;
      button.setAttribute('aria-description', declaration.behavior === 'hold' ? 'Hold' : 'Tap');
    }
    const size = index === 0 ? 64 : 44;
    const icon = this.hostDocument.createElement('span');
    icon.setAttribute('aria-hidden', 'true');
    const name = declaration?.icon ?? actionIcon(action, this.inputs.icons);
    const hardDrop =
      name === 'down' || iconForWords(actionLabel(action)) === 'down'
        ? Object.keys(this.inputs.actions).find(
            (candidate) =>
              this.inputs.actions[candidate] === 'button' &&
              (actionIcon(candidate, this.inputs.icons) === 'hard-drop' ||
                iconForWords(actionLabel(candidate)) === 'hard-drop'),
          )
        : undefined;
    let pointerId: number | undefined;
    let dropping = false;
    /* A button with a drag stick steers that stick while held, once the thumb moves past a tap's travel. */
    const dragStick =
      declaration?.dragStick && this.inputs.actions[declaration.dragStick] === 'stick'
        ? declaration.dragStick
        : undefined;
    if (dragStick) button.dataset.dragStick = dragStick;
    let [dragX, dragY] = [0, 0];
    let dragging = false;
    this.buttonResets.push(() => {
      pointerId = undefined;
      dropping = false;
      dragging = false;
    });
    icon.dataset.icon = name;
    icon.innerHTML = TOUCH_ICON_SVG[name];
    icon.style.display = 'block';
    icon.style.width = `${Math.round(size * 0.5)}px`;
    icon.style.height = `${Math.round(size * 0.5)}px`;
    button.append(icon);
    const inset = (64 - size) / 2;
    button.dataset.side = this.touchSide;
    button.dataset.ogmSafeSide = this.touchSide;
    button.style.setProperty('--ogm-landscape-offset', `${8 + index * 64 + inset}px`);
    button.style.setProperty('--ogm-landscape-bottom', `${8 + inset}px`);
    Object.assign(button.style, {
      position: 'absolute',
      right: this.touchSide === 'right' ? `${style.EDGE + (index % columns) * style.BUTTON_PITCH + inset}px` : 'auto',
      left: this.touchSide === 'left' ? `${style.EDGE + (index % columns) * style.BUTTON_PITCH + inset}px` : 'auto',
      bottom: `${base + Math.floor(index / columns) * style.BUTTON_PITCH + inset}px`,
      width: `${size}px`,
      height: `${size}px`,
    });
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      if (!this.shown(button) || button.hasAttribute('aria-disabled') || pointerId !== undefined) return;
      if (this.meantForFormer(action, event.clientX, event.clientY)) return;
      this.touchedAt.set(action, this.now());
      pointerId = event.pointerId;
      dragX = event.clientX;
      dragY = event.clientY;
      dragging = false;
      try {
        button.setPointerCapture?.(event.pointerId);
      } catch {
        // Match the stick fallback for browsers with partial pointer capture.
      }
      this.heldButtons.add(action);
      this.actions[action] = true;
      if (hardDrop && this.layout === 'gameplay') {
        const at = this.now();
        dropping =
          this.lastDownTap !== undefined && at >= this.lastDownTap && at - this.lastDownTap <= style.DOUBLE_DROP_MS;
        this.lastDownTap = dropping ? undefined : at;
        if (dropping) {
          this.shortcutDrop = hardDrop;
          this.actions[hardDrop] = true;
        }
      }
      this.startKeepalive();
      this.emit();
    });
    if (dragStick)
      button.addEventListener('pointermove', (event) => {
        if (event.pointerId !== pointerId || !this.shown(button)) return;
        let x = event.clientX - dragX;
        let y = event.clientY - dragY;
        const magnitude = Math.hypot(x, y);
        dragging ||= magnitude > style.TAP_TRAVEL;
        if (!dragging) return;
        if (magnitude > 50) {
          x *= 50 / magnitude;
          y *= 50 / magnitude;
        }
        this.actions[dragStick] = { x: x / 50, y: y / 50 };
        this.touches.pace(() => this.emit());
      });
    const letGo = (cancelled: boolean) => {
      if (pointerId !== undefined) this.touchedAt.set(action, this.now());
      pointerId = undefined;
      if (dragStick && dragging) this.actions[dragStick] = { x: 0, y: 0 };
      dragging = false;
      this.heldButtons.delete(action);
      this.actions[action] = this.shortcutDrop === action;
      if (hardDrop && dropping) {
        this.shortcutDrop = undefined;
        this.actions[hardDrop] = this.heldButtons.has(hardDrop);
      }
      if (cancelled) this.lastDownTap = undefined;
      dropping = false;
      this.emit();
      this.stopKeepaliveIfIdle();
    };
    const release = (event: PointerEvent) => {
      if (event.pointerId === pointerId) letGo(event.type === 'pointercancel');
    };
    button.addEventListener('pointerup', release);
    button.addEventListener('pointercancel', release);
    button.addEventListener('touchstart', (event) => event.preventDefault(), { passive: false });
    this.trackButtonState(button, action, label, () => {
      /* Greyed under a thumb: let go of the press as if it lifted. */
      if (pointerId === undefined) return;
      try {
        button.releasePointerCapture?.(pointerId);
      } catch {
        /* Partial pointer capture support. */
      }
      letGo(true);
    });
    return button;
  }

  private trackButtonState(button: HTMLButtonElement, action: string, label: string, onDisabled?: () => void): void {
    let badge: HTMLElement | undefined;
    const refresh = () => {
      const count = Object.hasOwn(this.badges, action) ? this.badges[action] : undefined;
      if (count === undefined) {
        badge?.remove();
        badge = undefined;
      } else {
        if (!badge) button.append((badge = style.createBadge(this.hostDocument, RIM, INK)));
        badge.textContent = count > 99 ? '99+' : String(count);
      }
      button.setAttribute('aria-label', count === undefined ? label : `${label}, ${count}`);
      const disabled = count === 0 || this.disabledButtons[action] === true;
      if (disabled) button.setAttribute('aria-disabled', 'true');
      else button.removeAttribute('aria-disabled');
      button.style.opacity = disabled ? style.DISABLED_OPACITY : '';
      if (disabled) onDisabled?.();
    };
    this.buttonViews.push(refresh);
    refresh();
  }

  private emit(cancelPending = false, touches = this.touches.take()): void {
    if (!this.enabled || this.modality.suppressed()) return;
    this.options.onFrame({
      playerIndex: this.options.playerIndex,
      tick: Math.max(0, Math.floor(this.now())),
      source: 'touch',
      ...(cancelPending ? { cancelPending: true } : {}),
      ...(touches.length ? { touches } : {}),
      actions: { ...this.actions },
    });
  }

  /** A tap just after the set changed, where another action a finger had just used stood: meant for that one (#4927). */
  private meantForFormer(action: string, x: number, y: number): boolean {
    if (this.now() >= this.formerUntil) return false;
    return this.formerPlaces.some(
      ({ action: former, box }) =>
        former !== action && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom,
    );
  }

  private shown(control: HTMLElement): boolean {
    return this.options.layer.contains(control) && !this.options.layer.hidden && control.style.visibility !== 'hidden';
  }

  private refreshVisibility(): void {
    const inactive = !this.enabled || this.loading || this.layout === 'none';
    const hidden =
      inactive ||
      (this.pointer
        ? this.pointerPaused
        : this.onScreenControls === 'hide' || (this.onScreenControls === 'auto' && this.modality.hidden()));
    this.options.layer.hidden = hidden;
    this.options.layer.setAttribute('aria-hidden', String(hidden));
    if (!hidden) this.placement.place();
    this.pointer?.setOnScreenControls(this.onScreenControls);
    this.pointer?.setEnabled(!hidden);
    const forwards = !this.pointer && this.inputs.controls?.[this.layout]?.touchEvents === true;
    this.areas.update();
    this.touches.show(forwards && !hidden && this.modality.getSnapshot() === 'touch');
  }

  private startKeepalive(): void {
    if (this.keepaliveTimer) return;
    this.keepaliveTimer = setInterval(() => this.emit(), 250);
  }

  private deactivate(emitReset: boolean): void {
    this.lastDownTap = undefined;
    this.heldButtons.clear();
    this.shortcutDrop = undefined;
    for (const reset of this.buttonResets) reset();
    this.areas.release();
    const active = Object.values(this.actions).some(isActive);
    Object.assign(this.actions, neutralActions(this.actions));
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = undefined;
    }
    this.touches.cancel();
    if (emitReset && (active || Object.keys(this.actions).length > 0)) this.emit(true);
  }

  private stopKeepaliveIfIdle(): void {
    if (!Object.values(this.actions).some(isActive) && this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = undefined;
    }
  }

  private readonly onKeydown = (event: KeyboardEvent) => this.noteKeyboardInput(this.now(), event);
  private readonly preventGesture = (event: Event) => event.preventDefault();
}
