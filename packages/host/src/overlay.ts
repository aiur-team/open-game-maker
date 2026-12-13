import type { GameManifest, OnScreenControlsMode } from '@ogm/contracts/game';
import type { ActionFrame, ActionValue, ControlsLayout, RigInputMapping } from '@ogm/contracts/input';

import { actionIcon, actionLabel, iconForWords, TOUCH_ICON_SVG } from '@ogm/contracts/touch-icons';

export { actionIcon, actionLabel };
export type { OnScreenControlsMode };

export type InputModality = 'touch' | 'pad' | 'keys';

type TouchMode = RigInputMapping['touch'];

/* The overlay's one look: a dark glass disc, a light rim, and dark ink on the light nub or a count badge. */
const SURFACE = 'rgba(0, 0, 0, 0.35)';
const RIM = 'rgba(255, 255, 255, 0.6)';
const INK = 'rgba(0, 0, 0, 0.7)';
const DISABLED_OPACITY = '0.4';
const EDGE = 24;
const STICK_SIZE = 100;
const STICK_TRAVEL = STICK_SIZE / 2;
const STICK_NUB_SIZE = 44;
const BUTTON_PITCH = 76;
const MID_SIZE = 56;
/* The nub can travel past the ring. Leave room for it and a gap above a touch at the top of the zone. */
const MID_STICK_CLEARANCE = STICK_TRAVEL + STICK_NUB_SIZE / 2 + 12;
/* The shell puts its 50px Back and Menu orbs 12px below the safe top. Keep a 12px gap below those. */
const MID_TOP_CLEARANCE = 74;
const DOUBLE_DROP_MS = 350;
/* A floating stick is barely there at rest and takes its full look under the thumb (#1542). */
const STICK_REST_OPACITY = '0.2';
/* A touch on a floating aim stick that ends this soon and this close to where it landed is a tap, not an aim (#1590);
   one that stays put longer holds the tap action down until it lifts (a held attack charges a spin, #1665). */
const TAP_MS = 250;
const TAP_TRAVEL = 12;
/* A tap holds its button this long, so a game that samples once per tick still sees the press. */
const TAP_PULSE_MS = 100;
/* After a release the floating aim stick stays put this long, and a thumb landing this close reuses it (#1531 r3). */
const ANCHOR_HOLD_MS = 1500;
const ANCHOR_REACH = 70;
const STICK_HELD_OPACITY = '0.6';
/* What `@gm/sdk/menu` reads: the first stick moves focus, the first button confirms and the third goes back. */
const MENU_BUTTONS = [0, 2];

const LANDSCAPE_CSS = `
[data-ogm-mid-controls] {
  --ogm-mid-ceiling: calc(100% - ${MID_SIZE + MID_TOP_CLEARANCE}px - env(safe-area-inset-top, 0px));
}
[data-ogm-mid-controls] > [data-ogm-stick-zone] {
  max-height: calc(var(--ogm-mid-ceiling) - ${MID_STICK_CLEARANCE}px);
}
[data-ogm-mid] {
  bottom: min(max(calc(50% - ${MID_SIZE / 2}px), calc(var(--ogm-mid-floor) + ${MID_STICK_CLEARANCE}px)), var(--ogm-mid-ceiling));
}
[data-ogm-mid="left"] { transform: translateX(env(safe-area-inset-left, 0px)); }
[data-ogm-mid="right"] { transform: translateX(calc(-1 * env(safe-area-inset-right, 0px))); }
[data-ogm-safe-side="left"] { transform: translate(env(safe-area-inset-left, 0px), calc(-1 * env(safe-area-inset-bottom, 0px))); }
[data-ogm-safe-side="right"] { transform: translate(calc(-1 * env(safe-area-inset-right, 0px)), calc(-1 * env(safe-area-inset-bottom, 0px))); }
@media (orientation: landscape) {
  [data-ogm-dpad][data-side="left"] { left: 8px !important; bottom: 8px !important; }
  [data-ogm-dpad][data-side="right"] { right: 8px !important; bottom: 8px !important; }
  [data-ogm-compact-button][data-side="left"] { left: var(--ogm-landscape-offset) !important; bottom: var(--ogm-landscape-bottom) !important; }
  [data-ogm-compact-button][data-side="right"] { right: var(--ogm-landscape-offset) !important; bottom: var(--ogm-landscape-bottom) !important; }
}`;

export interface TouchOverlayOptions {
  layer: HTMLElement;
  inputs: GameManifest['inputs'];
  touch: TouchMode;
  playerIndex: number;
  onFrame: (frame: ActionFrame) => void;
  now?: () => number;
  coarsePointer?: () => boolean;
  canTouch?: () => boolean;
  physical?: boolean;
  onVisibilityChange?: (visible: boolean) => void;
  onModalityChange?: (modality: InputModality) => void;
  window?: Window;
  document?: Document;
}

export class TouchOverlay {
  private readonly now: () => number;
  private readonly coarsePointer: () => boolean;
  private canTouch: () => boolean;
  private physical: boolean;
  private mode: OnScreenControlsMode = 'auto';
  private modalityValue: InputModality;
  private readonly hostWindow: Window;
  private readonly hostDocument: Document;
  private readonly actions: Record<string, ActionValue> = {};
  private inputs: GameManifest['inputs'];
  private touch: TouchMode;
  private enabled = true;
  private touchSide: 'left' | 'right' = 'right';
  private layout: ControlsLayout = 'gameplay';
  private loading = false;
  private outsideMenu: HTMLElement[] = [];
  private keepaliveTimer: ReturnType<typeof setInterval> | undefined;
  private clearDpadPointers: (() => void) | undefined;
  private lastDownTap: number | undefined;
  private buttonResets: (() => void)[] = [];
  private readonly heldButtons = new Set<string>();
  private badges: Readonly<Record<string, number>> = {};
  private disabledButtons: Readonly<Record<string, boolean>> = {};
  private buttonViews: (() => void)[] = [];
  private clusterObserver: ResizeObserver | undefined;
  private shortcutDrop: string | undefined;

  constructor(private readonly options: TouchOverlayOptions) {
    this.inputs = options.inputs;
    this.touch = options.touch;
    this.now = options.now ?? (() => performance.now());
    this.hostWindow = options.window ?? window;
    this.hostDocument = options.document ?? document;
    this.coarsePointer =
      options.coarsePointer ?? (() => this.hostWindow.matchMedia?.('(pointer: coarse)').matches ?? false);
    this.physical = options.physical ?? false;
    this.canTouch = options.canTouch ?? (() => !this.physical && this.coarsePointer());
    this.modalityValue = this.physical ? 'pad' : this.coarsePointer() ? 'touch' : 'keys';
    if (!this.hostDocument.getElementById('ogm-touch-landscape-style')) {
      const style = this.hostDocument.createElement('style');
      style.id = 'ogm-touch-landscape-style';
      style.textContent = LANDSCAPE_CSS;
      this.hostDocument.head.append(style);
    }
    Object.assign(options.layer.style, { position: 'absolute', inset: '0', pointerEvents: 'none' });
    this.hostWindow.addEventListener('keydown', this.onKeydown);
    this.hostWindow.addEventListener('pointerdown', this.onPointerDown, true);
    this.hostDocument.addEventListener('gesturestart', this.preventGesture, { passive: false });
    this.render();
  }

  setInputs(inputs: GameManifest['inputs'], touch: TouchMode): void {
    this.deactivate(true);
    this.inputs = inputs;
    this.touch = touch;
    for (const action of Object.keys(this.actions)) delete this.actions[action];
    this.render();
  }

  setTouchSide(side: 'left' | 'right'): void {
    if (this.touchSide === side) return;
    this.deactivate(true);
    this.touchSide = side;
    this.render();
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled && !enabled) this.deactivate(true);
    this.enabled = enabled;
    this.refreshVisibility();
  }

  /** The game's choice for its current screen; `menu` keeps only what a menu reads, in the same places. */
  setLayout(layout: ControlsLayout): void {
    if (layout === this.layout) return;
    this.deactivate(true);
    const menuChanged = (this.layout === 'menu') !== (layout === 'menu');
    this.layout = layout;
    /* Whether the stick floats depends on `menu`, so entering or leaving it re-renders even without declared sets. */
    if (this.inputs.controls || this.inputs.touchGroups || menuChanged) this.render();
    else {
      this.applyLayout();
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

  get modality(): InputModality {
    return this.modalityValue;
  }

  get visible(): boolean {
    return !this.options.layer.hidden;
  }

  setVisibilityMode(mode: OnScreenControlsMode): void {
    this.mode = mode;
    this.refreshVisibility(true);
  }

  setDeviceFacts({ physical, canTouch }: { physical: boolean; canTouch: () => boolean }): void {
    const becamePhysical = physical && !this.physical;
    this.physical = physical;
    this.canTouch = canTouch;
    if (becamePhysical && this.modalityValue !== 'pad') this.setModality('pad');
    else this.refreshVisibility(true);
  }

  noteGamepadInput(): void {
    this.setModality('pad');
  }

  noteKeyboardInput(): void {
    this.setModality('keys');
  }

  noteTouchInput(): void {
    this.setModality('touch');
  }

  notePadsLost(): void {
    if (this.canTouch()) this.noteTouchInput();
  }

  dispose(): void {
    this.deactivate(false);
    this.clusterObserver?.disconnect();
    this.hostWindow.removeEventListener('keydown', this.onKeydown);
    this.hostWindow.removeEventListener('pointerdown', this.onPointerDown, true);
    this.hostDocument.removeEventListener('gesturestart', this.preventGesture);
    if (this.keepaliveTimer) clearInterval(this.keepaliveTimer);
    this.options.layer.replaceChildren();
  }

  private render(): void {
    const layer = this.options.layer;
    this.clusterObserver?.disconnect();
    this.clusterObserver = undefined;
    layer.replaceChildren();
    layer.removeAttribute('data-ogm-mid-controls');
    this.clearDpadPointers = undefined;
    this.buttonResets = [];
    this.buttonViews = [];
    this.outsideMenu = [];
    const controls = this.inputs.controls;
    const selected = controls && Object.hasOwn(controls, this.layout) ? controls[this.layout] : undefined;
    if (this.inputs.controls && !selected) return this.refreshVisibility();
    const entries = Object.entries(this.inputs.actions);
    if (!selected && this.touch === 'tap') return this.refreshVisibility();
    const touchGroups = !controls && this.layout === 'gameplay' ? this.inputs.touchGroups : undefined;
    /* A tap set whose buttons name a side lines them up at the edges like touch groups (#1749). */
    const sided =
      selected?.layout === 'tap' && selected.buttons.some((button) => button.side) ? selected.buttons : undefined;
    if (touchGroups || sided) {
      for (const side of ['left', 'right'] as const) {
        const group = (
          sided
            ? sided
                .filter((button) => (button.side ?? 'right') === side)
                .map((button) => [button.action, button] as const)
            : (touchGroups?.[side] ?? []).map((action) => [action, undefined] as const)
        ).filter(([action]) => this.inputs.actions[action] === 'button');
        group.forEach(([action, declaration], index) => {
          const button = this.createButton(action, 0, EDGE, 2, declaration);
          const physicalSide = this.touchSide === 'left' ? (side === 'left' ? 'right' : 'left') : side;
          button.dataset.side = physicalSide;
          button.dataset.ogmSafeSide = physicalSide;
          button.style.right =
            physicalSide === 'right' ? `${EDGE + ((sided ? group.length : 2) - 1 - index) * BUTTON_PITCH}px` : 'auto';
          button.style.left = physicalSide === 'left' ? `${EDGE + index * BUTTON_PITCH}px` : 'auto';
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
    const base = EDGE + (aboveStick ? STICK_SIZE + 12 : 0);
    const columns = aboveStick ? 3 : 2;
    const midOnClusterSide = buttons.some(([, button]) => button?.position === 'mid-right');
    const raisedRow: HTMLElement[] = [];
    let clusterMid: HTMLElement | undefined;
    /* Mid buttons leave the cluster without a gap: the next button takes the primary slot. */
    let midsBefore = 0;
    buttons.forEach(([action, declaration], declared) => {
      const mid = declaration?.position === 'mid-left' || declaration?.position === 'mid-right';
      const index = declared - midsBefore;
      if (mid) midsBefore += 1;
      /* A mid-right button mirrors with the cluster. Leave the outer slot in the raised second row clear. */
      const slot = aboveStick && midOnClusterSide && index === columns ? index + 1 : index;
      const button = this.createButton(action, slot, base, columns, declaration);
      if (declaration?.position === 'bottom-center') {
        /* Centred on the bottom edge whatever the hand, lifted over the home indicator. */
        delete button.dataset.side;
        delete button.dataset.ogmSafeSide;
        Object.assign(button.style, {
          left: '50%',
          right: 'auto',
          bottom: `${EDGE}px`,
          width: '64px',
          height: '64px',
          transform: 'translate(-50%, calc(-1 * env(safe-area-inset-bottom, 0px)))',
        });
        layer.append(button);
        return;
      }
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
          left: side === 'left' ? `${EDGE}px` : 'auto',
          right: side === 'right' ? `${EDGE}px` : 'auto',
          bottom: '',
          width: `${MID_SIZE}px`,
          height: `${MID_SIZE}px`,
        });
        const icon = button.querySelector<HTMLElement>('[data-icon]')!;
        icon.style.width = icon.style.height = `${MID_SIZE / 2}px`;
        layer.append(button);
        return;
      }
      if (!aboveStick) button.dataset.ogmCompactButton = '';
      if (aboveStick && midOnClusterSide && index < columns) raisedRow[index] = button;
      if (!selected && !MENU_BUTTONS.includes(index)) this.outsideMenu.push(button);
      layer.append(button);
    });
    this.applyLayout();
    this.refreshVisibility();
    const primary = raisedRow[0];
    if (primary && clusterMid) this.keepClusterClear(primary, clusterMid, raisedRow);
  }

  private keepClusterClear(primary: HTMLElement, mid: HTMLElement, row: HTMLElement[]): void {
    const inward = `${this.touchSide === 'right' ? -BUTTON_PITCH : BUTTON_PITCH}px`;
    const adjust = () => {
      const outer = primary.getBoundingClientRect();
      const edge = mid.getBoundingClientRect();
      /* The outer control shares the mid button's column. Move the whole row to preserve its spacing. */
      const shift = outer.top < edge.bottom && edge.top < outer.bottom ? inward : '';
      row.forEach((button) => (button.style.translate = shift));
    };
    adjust();
    if (typeof ResizeObserver === 'undefined') return;
    this.clusterObserver = new ResizeObserver(adjust);
    this.clusterObserver.observe(this.options.layer);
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
      left: side === 'left' ? `${EDGE}px` : 'auto',
      right: side === 'right' ? `${EDGE}px` : 'auto',
      bottom: `${EDGE}px`,
      width: `${STICK_SIZE}px`,
      height: `${STICK_SIZE}px`,
      borderRadius: '50%',
      background: SURFACE,
      border: `1px solid ${RIM}`,
      pointerEvents: 'auto',
      touchAction: 'none',
      ...(zone ? { opacity: STICK_REST_OPACITY, transition: 'opacity 150ms' } : {}),
    });
    const nub = this.hostDocument.createElement('span');
    nub.style.display = 'block';
    nub.style.width = `${STICK_NUB_SIZE}px`;
    nub.style.height = `${STICK_NUB_SIZE}px`;
    nub.style.margin = `${(STICK_SIZE - STICK_NUB_SIZE) / 2}px`;
    nub.style.borderRadius = '50%';
    nub.style.background = RIM;
    if (tap) {
      /* The stick is also the tap action's button, so it carries that action's icon. */
      const icon = this.hostDocument.createElement('span');
      icon.setAttribute('aria-hidden', 'true');
      const name = actionIcon(tap, this.inputs.icons);
      icon.dataset.icon = name;
      icon.innerHTML = TOUCH_ICON_SVG[name];
      Object.assign(icon.style, {
        display: 'block',
        width: '24px',
        height: '24px',
        margin: '10px',
        color: INK,
      });
      nub.append(icon);
    }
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
    /* Where a tap stick was last anchored, kept for ANCHOR_HOLD_MS after the thumb lifts. */
    let anchor: { x: number; y: number; until: number } | undefined;
    let anchorTimer: ReturnType<typeof setTimeout> | undefined;
    const rest = () => {
      anchor = undefined;
      if (anchorTimer) clearTimeout(anchorTimer);
      anchorTimer = undefined;
      stick.style.translate = '';
      stick.style.opacity = STICK_REST_OPACITY;
    };
    const move = (event: PointerEvent) => {
      let x = event.clientX - startX;
      let y = event.clientY - startY;
      const magnitude = Math.hypot(x, y);
      travel = Math.max(travel, magnitude);
      if (magnitude > STICK_TRAVEL) {
        x *= STICK_TRAVEL / magnitude;
        y *= STICK_TRAVEL / magnitude;
      }
      /* A tap stick aims only once the thumb has moved past a tap's travel, so a tap's wobble never turns the hero. */
      const aiming = !tap || travel > TAP_TRAVEL;
      /* A drag before the hold starts is an aim, never a held press. */
      if (aiming && !holding && holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = undefined;
      }
      this.actions[action] = aiming ? { x: x / STICK_TRAVEL, y: y / STICK_TRAVEL } : { x: 0, y: 0 };
      nub.style.transform = `translate(${x}px, ${y}px)`;
      this.emit();
    };
    this.buttonResets.push(() => {
      pointerId = undefined;
      if (tapTimer) clearTimeout(tapTimer);
      tapTimer = undefined;
      endHold();
      nub.style.transform = '';
      if (zone) rest();
    });
    const start = (event: PointerEvent, target: HTMLElement) => {
      if (!this.shown(stick) || (zone && pointerId !== undefined)) return;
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
          Math.hypot(startX - anchor.x, startY - anchor.y) <= ANCHOR_REACH;
        if (anchorTimer) clearTimeout(anchorTimer);
        anchorTimer = undefined;
        if (!keep) {
          /* Re-centre under the thumb with `translate`, which leaves the safe-area `transform` and the rest box alone. */
          stick.style.translate = '';
          const box = stick.getBoundingClientRect();
          /* The resting disc can catch a touch above a capped zone on a short screen. Measure its input from the thumb. */
          const mid =
            target === stick ? this.options.layer.querySelector<HTMLElement>(`[data-ogm-mid="${side}"]`) : null;
          const anchorY = mid ? Math.max(startY, mid.getBoundingClientRect().bottom + MID_STICK_CLEARANCE) : startY;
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
          if (pointerId === undefined || travel > TAP_TRAVEL) return;
          holding = true;
          this.actions[tap] = true;
          this.emit();
        }, TAP_MS);
      }
      this.startKeepalive();
      this.emit();
    };
    stick.addEventListener('pointerdown', (event) => start(event, stick));
    stick.addEventListener('pointermove', (event) => {
      /* A layout change hides the stick under a thumb that keeps dragging; it must not steer anything. */
      if (event.pointerId === pointerId && this.shown(stick)) move(event);
    });
    const release = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      pointerId = undefined;
      this.actions[action] = { x: 0, y: 0 };
      const held = holding;
      endHold();
      nub.style.transform = '';
      if (zone && tap && anchor) {
        anchor.until = this.now() + ANCHOR_HOLD_MS;
        stick.style.opacity = STICK_HELD_OPACITY;
        if (anchorTimer) clearTimeout(anchorTimer);
        anchorTimer = setTimeout(rest, ANCHOR_HOLD_MS);
      } else if (zone) rest();
      /* A flick can land its whole travel on the pointerup with no pointermove before it. */
      if (event.type === 'pointerup')
        travel = Math.max(travel, Math.hypot(event.clientX - startX, event.clientY - startY));
      if (tap && !held && event.type === 'pointerup' && travel <= TAP_TRAVEL && this.now() - downAt <= TAP_MS) {
        if (tapTimer) clearTimeout(tapTimer);
        this.actions[tap] = true;
        tapTimer = setTimeout(() => {
          tapTimer = undefined;
          /* An on-screen button for the same action may still be held. */
          this.actions[tap] = this.heldButtons.has(tap);
          this.emit();
          this.stopKeepaliveIfIdle();
        }, TAP_PULSE_MS);
      }
      this.emit();
      this.stopKeepaliveIfIdle();
    };
    stick.addEventListener('pointerup', release);
    stick.addEventListener('pointercancel', release);
    stick.addEventListener('touchstart', (event) => event.preventDefault(), { passive: false });
    if (!zone) return stick;
    /* Hiding the controls mid-drag drops the capture without a pointerup; the stick still goes back to rest. */
    stick.addEventListener('lostpointercapture', release);
    /* Behind the stick and every button, so a button in the zone still takes its touch first. */
    const area = this.hostDocument.createElement('div');
    area.dataset.ogmStickZone = action;
    Object.assign(area.style, {
      position: 'absolute',
      left: side === 'left' ? '0' : 'auto',
      right: side === 'right' ? '0' : 'auto',
      bottom: '0',
      width: `${zone.width * 100}%`,
      height: `${zone.height * 100}%`,
      pointerEvents: 'auto',
      touchAction: 'none',
    });
    area.addEventListener('pointerdown', (event) => start(event, area));
    area.addEventListener('pointermove', (event) => {
      if (event.pointerId === pointerId && this.shown(stick)) move(event);
    });
    area.addEventListener('pointerup', release);
    area.addEventListener('pointercancel', release);
    area.addEventListener('lostpointercapture', release);
    area.addEventListener('touchstart', (event) => event.preventDefault(), { passive: false });
    this.options.layer.prepend(area);
    return stick;
  }

  private createDpad(action: string): HTMLElement {
    const pad = this.hostDocument.createElement('div');
    const side = this.touchSide === 'left' ? 'right' : 'left';
    pad.dataset.stick = action;
    pad.dataset.dpad = '';
    pad.dataset.ogmDpad = '';
    pad.dataset.side = side;
    pad.dataset.ogmSafeSide = side;
    pad.setAttribute('role', 'group');
    pad.setAttribute('aria-label', actionLabel(action));
    Object.assign(pad.style, {
      position: 'absolute',
      left: side === 'left' ? `${EDGE}px` : 'auto',
      right: side === 'right' ? `${EDGE}px` : 'auto',
      bottom: `${EDGE}px`,
      width: '132px',
      height: '132px',
      pointerEvents: 'auto',
      touchAction: 'none',
    });
    const directions = [
      { name: 'up', x: 0, y: -1, left: 44, top: 0, icon: 'jump' },
      { name: 'left', x: -1, y: 0, left: 0, top: 44, icon: 'left' },
      { name: 'right', x: 1, y: 0, left: 88, top: 44, icon: 'right' },
      { name: 'down', x: 0, y: 1, left: 44, top: 88, icon: 'down' },
    ] as const;
    const active = new Map<number, (typeof directions)[number] | undefined>();
    this.clearDpadPointers = () => active.clear();
    const update = () => {
      let x = 0,
        y = 0;
      for (const direction of active.values()) {
        if (!direction) continue;
        x += direction.x;
        y += direction.y;
      }
      this.actions[action] = { x: Math.sign(x), y: Math.sign(y) };
      this.emit();
    };
    for (const direction of directions) {
      const button = this.hostDocument.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label', `${actionLabel(action)} ${direction.name}`);
      button.dataset.direction = direction.name;
      button.innerHTML = TOUCH_ICON_SVG[direction.icon];
      Object.assign(button.style, {
        position: 'absolute',
        left: `${direction.left}px`,
        top: `${direction.top}px`,
        width: '44px',
        height: '44px',
        padding: '5px',
        display: 'grid',
        placeItems: 'center',
        color: 'white',
        border: `1px solid ${RIM}`,
        borderRadius: '6px',
        background: SURFACE,
        touchAction: 'none',
      });
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        if (!this.shown(pad)) return;
        try {
          button.setPointerCapture(event.pointerId);
        } catch {
          /* Partial pointer capture support. */
        }
        active.set(event.pointerId, direction);
        this.startKeepalive();
        update();
      });
      button.addEventListener('pointermove', (event) => {
        if (!active.has(event.pointerId) || !this.shown(pad)) return;
        const hit = this.hostDocument.elementFromPoint(event.clientX, event.clientY)?.closest('[data-direction]');
        const next =
          hit && pad.contains(hit)
            ? directions.find((item) => item.name === hit.getAttribute('data-direction'))
            : undefined;
        if (active.get(event.pointerId) === next) return;
        active.set(event.pointerId, next);
        update();
      });
      const release = (event: PointerEvent) => {
        if (!active.delete(event.pointerId) || !this.shown(pad)) return;
        update();
        this.stopKeepaliveIfIdle();
      };
      button.addEventListener('pointerup', release);
      button.addEventListener('pointercancel', release);
      pad.append(button);
    }
    return pad;
  }

  private createButton(
    action: string,
    index: number,
    base: number,
    columns: number,
    declaration?: NonNullable<GameManifest['inputs']['controls']>[string]['buttons'][number],
  ): HTMLButtonElement {
    const button = this.hostDocument.createElement('button');
    button.type = 'button';
    button.dataset.action = action;
    const label = declaration?.label ?? actionLabel(action);
    button.setAttribute('aria-label', label);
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
    let dragX = 0;
    let dragY = 0;
    let dragging = false;
    let disabled = false;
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
      right: this.touchSide === 'right' ? `${EDGE + (index % columns) * BUTTON_PITCH + inset}px` : 'auto',
      left: this.touchSide === 'left' ? `${EDGE + (index % columns) * BUTTON_PITCH + inset}px` : 'auto',
      bottom: `${base + Math.floor(index / columns) * BUTTON_PITCH + inset}px`,
      width: `${size}px`,
      height: `${size}px`,
      display: 'grid',
      placeItems: 'center',
      padding: '0',
      color: 'white',
      borderRadius: '50%',
      background: SURFACE,
      border: `1px solid ${RIM}`,
      pointerEvents: 'auto',
      touchAction: 'none',
    });
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      if (!this.shown(button) || disabled || pointerId !== undefined) return;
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
        dropping = this.lastDownTap !== undefined && at >= this.lastDownTap && at - this.lastDownTap <= DOUBLE_DROP_MS;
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
        dragging ||= magnitude > TAP_TRAVEL;
        if (!dragging) return;
        if (magnitude > 50) {
          x *= 50 / magnitude;
          y *= 50 / magnitude;
        }
        this.actions[dragStick] = { x: x / 50, y: y / 50 };
        this.emit();
      });
    const letGo = (cancelled: boolean) => {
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
    let badge: HTMLElement | undefined;
    const refresh = () => {
      const count = Object.hasOwn(this.badges, action) ? this.badges[action] : undefined;
      if (count === undefined) {
        badge?.remove();
        badge = undefined;
      } else {
        if (!badge) {
          badge = this.hostDocument.createElement('span');
          badge.setAttribute('aria-hidden', 'true');
          badge.dataset.badge = '';
          Object.assign(badge.style, {
            position: 'absolute',
            top: '-4px',
            right: '-4px',
            boxSizing: 'border-box',
            minWidth: '20px',
            height: '20px',
            padding: '0 5px',
            borderRadius: '10px',
            background: RIM,
            color: INK,
            font: '600 12px/20px system-ui, sans-serif',
            textAlign: 'center',
            pointerEvents: 'none',
          });
          button.append(badge);
        }
        badge.textContent = count > 99 ? '99+' : String(count);
      }
      button.setAttribute('aria-label', count === undefined ? label : `${label}, ${count}`);
      disabled = count === 0 || this.disabledButtons[action] === true;
      if (disabled) button.setAttribute('aria-disabled', 'true');
      else button.removeAttribute('aria-disabled');
      button.style.opacity = disabled ? DISABLED_OPACITY : '';
      /* Greyed under a thumb: let go of the press as if it lifted. */
      if (disabled && pointerId !== undefined) {
        try {
          button.releasePointerCapture?.(pointerId);
        } catch {
          /* Partial pointer capture support. */
        }
        letGo(true);
      }
    };
    this.buttonViews.push(refresh);
    refresh();
    return button;
  }

  private emit(cancelPending = false): void {
    if (!this.enabled || !this.visible) return;
    this.options.onFrame({
      playerIndex: this.options.playerIndex,
      tick: Math.max(0, Math.floor(this.now())),
      source: 'touch',
      ...(cancelPending ? { cancelPending: true } : {}),
      actions: { ...this.actions },
    });
  }

  private setModality(modality: InputModality): void {
    if (modality === this.modalityValue) return;
    this.modalityValue = modality;
    this.refreshVisibility(true);
    this.options.onModalityChange?.(modality);
  }

  private shown(control: HTMLElement): boolean {
    return this.options.layer.contains(control) && !this.options.layer.hidden && control.style.visibility !== 'hidden';
  }

  private applyLayout(): void {
    for (const control of this.outsideMenu) control.style.visibility = this.layout === 'menu' ? 'hidden' : '';
  }

  private refreshVisibility(releaseOnHide = false): void {
    const hidden =
      !this.enabled ||
      this.loading ||
      this.layout === 'none' ||
      this.mode === 'hide' ||
      (this.mode === 'auto' && (this.modalityValue !== 'touch' || !this.canTouch()));
    const changed = this.options.layer.hidden !== hidden;
    if (releaseOnHide && changed && hidden) this.deactivate(true);
    this.options.layer.hidden = hidden;
    this.options.layer.setAttribute('aria-hidden', String(hidden));
    if (changed) this.options.onVisibilityChange?.(!hidden);
  }

  private startKeepalive(): void {
    if (this.keepaliveTimer) return;
    this.keepaliveTimer = setInterval(() => this.emit(), 250);
  }

  private deactivate(emitReset: boolean): void {
    this.clearDpadPointers?.();
    this.lastDownTap = undefined;
    this.heldButtons.clear();
    this.shortcutDrop = undefined;
    for (const reset of this.buttonResets) reset();
    let active = false;
    for (const [action, value] of Object.entries(this.actions)) {
      if (typeof value === 'boolean') {
        active ||= value;
        this.actions[action] = false;
      } else if (typeof value === 'number') {
        active ||= value !== 0;
        this.actions[action] = 0;
      } else {
        active ||= value.x !== 0 || value.y !== 0;
        this.actions[action] = { x: 0, y: 0 };
      }
    }
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = undefined;
    }
    if (emitReset && (active || Object.keys(this.actions).length > 0)) this.emit(true);
  }

  private stopKeepaliveIfIdle(): void {
    const active = Object.values(this.actions).some((value) =>
      typeof value === 'boolean' ? value : typeof value === 'number' ? value !== 0 : value.x !== 0 || value.y !== 0,
    );
    if (!active && this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = undefined;
    }
  }

  private readonly onKeydown = () => this.noteKeyboardInput();
  private readonly onPointerDown = (event: PointerEvent) => {
    if (event.pointerType === 'touch') this.noteTouchInput();
  };
  private readonly preventGesture = (event: Event) => event.preventDefault();
}
