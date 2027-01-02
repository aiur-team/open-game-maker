import { TouchOverlay } from '@gm/host';
import {
  DESIGN_LIMITS,
  touchIconSchema,
  type ControllerLayout,
  type ControlPlace,
  type GameManifest,
  type TouchIcon,
} from '@ogm/contracts/browser';
import { actionIcon, actionLabel } from '@ogm/contracts/touch-icons';

import { BASE, baseSize, type Design, type DesignControl, type Frame, type Zone } from './design-model';

type Inputs = GameManifest['inputs'];
type ControlSet = NonNullable<Inputs['controls']>[string];
type SetButton = ControlSet['buttons'][number];

/** A screen shape, as the host picks places: landscape only when wider than tall. */
export type Shape = 'portrait' | 'landscape';
export const shapeOf = (frame: Frame): Shape => (frame.width > frame.height ? 'landscape' : 'portrait');

/** Where Edit starts a design from scratch. */
export const CUSTOM = 'custom';

/* The host's own size for each button slot: its first button is larger. */
const HOST_BUTTON = { first: 64, other: 44 };
const round = (value: number) => Math.round(value * 100) / 100;
const between = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** The controls that play: those with an action of their kind in this game, up to what the host draws. */
export function playingControls(design: Design, inputs: Inputs): { sticks: DesignControl[]; buttons: DesignControl[] } {
  const plays = (control: DesignControl) =>
    !!control.action && inputs.actions[control.action] === (control.type === 'stick' ? 'stick' : 'button');
  const playing = design.controls.filter(plays);
  return {
    sticks: playing.filter((control) => control.type === 'stick').slice(0, DESIGN_LIMITS.stick),
    buttons: playing.filter((control) => control.type === 'button').slice(0, DESIGN_LIMITS.button),
  };
}

/**
 * The layout the host plays from a design: a gameplay set of the controls that have an action, each pinned where it
 * was placed in this screen shape, at its size, with its icon or blank, and a floating stick's area. The other shape
 * keeps where `previous` put each control (with this size and icon), or the host's own place when it has none.
 * A button keeps the game's own behaviour, label and drag stick for that action; the game's tap on its second stick
 * stays when that stick is second here too. The design rides along so the editor opens it as it was left.
 */
export function layoutFromDesign(
  design: Design,
  source: string,
  inputs: Inputs,
  shape: Shape,
  previous?: ControllerLayout,
): ControllerLayout {
  const own = inputs.controls?.gameplay;
  const { sticks, buttons } = playingControls(design, inputs);
  const [first, second] = sticks;
  const declared = (action: string) => own?.buttons.find((button) => button.action === action);
  const set: ControlSet = {
    layout: second ? 'two-stick' : first?.dpad ? 'dpad' : first ? 'stick' : 'tap',
    ...(first && { stick: first.action, ...(!first.dpad && { stickMode: first.float ? 'floating' : 'fixed' }) }),
    ...(second && {
      secondStick: second.action,
      secondStickMode: second.float ? 'floating' : 'fixed',
      ...(own?.secondStickTap && own.secondStick === second.action && { secondStickTap: own.secondStickTap }),
    }),
    buttons: buttons.map((button): SetButton => {
      const action = button.action!;
      const game = declared(action);
      const dragStick = game?.dragStick && sticks.some((stick) => stick.action === game.dragStick);
      return {
        action,
        icon: button.icon ?? game?.icon ?? actionIcon(action, inputs.icons),
        label: game?.label ?? actionLabel(action),
        behavior: game?.behavior ?? 'hold',
        ...(dragStick && { dragStick: game.dragStick }),
      };
    }),
  };
  const places: Record<string, ControlPlace> = {};
  for (const control of sticks)
    places[`stick:${control.action!}`] = {
      x: control.x,
      y: control.y,
      size: round(between(control.size / 100, 0.5, 2)),
      icon: control.icon ?? 'none',
      ...(control.float && control.zone && { zone: control.zone }),
    };
  buttons.forEach((control, index) => {
    const host = index === 0 ? HOST_BUTTON.first : HOST_BUTTON.other;
    places[`button:${control.action!}`] = {
      x: control.x,
      y: control.y,
      size: round(between((BASE.button * control.size) / 100 / host, 0.5, 2)),
      icon: control.icon ?? 'none',
    };
  });
  const other = shape === 'portrait' ? 'landscape' : 'portrait';
  const kept: Record<string, ControlPlace> = {};
  /* A control keeps its other-shape place through a new action: found by what it played before. */
  // ponytail: a control unassigned and later reassigned loses its other-shape place; per-shape design x/y would keep it.
  const was = new Map(previous?.design?.controls.map((control) => [control.id, placeKey(control)]));
  for (const control of [...sticks, ...buttons]) {
    const key = placeKey(control);
    const place = { ...places[key]! };
    delete place.zone;
    const there = previous?.[other]?.[was.get(control.id) ?? key];
    if (there)
      kept[key] = { ...place, x: there.x, y: there.y, ...(control.float && there.zone && { zone: there.zone }) };
  }
  return { version: 1, set, [shape]: places, [other]: kept, design: { source, ...design } };
}

const placeKey = (control: DesignControl) => `${control.type}:${control.action}`;

/** A design saved with a layout, as the editor left it. */
export function savedDesign(layout: ControllerLayout | undefined): { design: Design; source: string } | undefined {
  if (!layout?.design) return undefined;
  const { source, ...design } = layout.design;
  return { design, source };
}

/**
 * A saved design seated on this screen shape: each playing control where play draws it here (its place in this shape,
 * else the host's own spot), and a set's handle and unassigned members moved with it, so the canvas shows what this
 * shape plays.
 */
export function seatDesign(
  design: Design,
  layout: ControllerLayout | undefined,
  inputs: Inputs,
  frame: Frame,
  side?: 'left' | 'right',
): Design {
  const places = layout?.[shapeOf(frame)] ?? {};
  const key = placeKey;
  const { sticks, buttons } = playingControls(design, inputs);
  const playing = new Set([...sticks, ...buttons]);
  const measure = () => new Map(designFromHost(inputs, layout, frame, true, side).controls.map((c) => [key(c), c]));
  const drawn = [...playing].some((control) => !places[key(control)]) ? measure() : undefined;
  const shift = new Map<string, { x: number; y: number }>();
  const controls = design.controls.map((control) => {
    const at = playing.has(control) ? (places[key(control)] ?? drawn?.get(key(control))) : undefined;
    if (!at) return control;
    if (control.group && !shift.has(control.group))
      shift.set(control.group, { x: at.x - control.x, y: at.y - control.y });
    if (!control.float) return { ...control, x: at.x, y: at.y };
    /* A floating area is this shape's own; without one here, the host's own area shows. */
    const rest = { ...control };
    delete rest.zone;
    return { ...rest, x: at.x, y: at.y, ...(at.zone && { zone: at.zone }) };
  });
  const moved = controls.map((control, index) => {
    const by = !playing.has(design.controls[index]!) && control.group && shift.get(control.group);
    return by ? { ...control, x: between(control.x + by.x, 0, 1), y: between(control.y + by.y, 0, 1) } : control;
  });
  const groups = design.groups.map((group) => {
    const by = shift.get(group.id);
    return by ? { ...group, x: between(group.x + by.x, 0, 1), y: between(group.y + by.y, 0, 1) } : group;
  });
  return { ...design, controls: moved, groups };
}

/** A control the host drew, measured on its layer: what it is and where, as fractions of the layer. */
export type DrawnControl = {
  type: DesignControl['type'];
  action: string;
  dpad?: boolean;
  icon?: string;
  /** Centre and diameter in pixels from the layer's top left. */
  x: number;
  y: number;
  width: number;
  /** A floating stick's area in pixels, when it floats. */
  zone?: { left: number; top: number; width: number; height: number };
};

/**
 * A design from the controls the host drew: each in its place and size, a floating stick with its area. With
 * `keep: false` (copying another game) the controls come without their actions or icons.
 */
export function designFromDrawn(drawn: DrawnControl[], frame: Frame, keep: boolean): Design {
  const fraction = (value: number, of: number) => between(value / of, 0, 1);
  const controls = drawn.map((control, index): DesignControl => {
    const icon = touchIconSchema.safeParse(control.icon).data as TouchIcon | undefined;
    const zone: Zone | undefined = control.zone && {
      x: fraction(control.zone.left, frame.width),
      y: fraction(control.zone.top, frame.height),
      width: fraction(control.zone.width, frame.width),
      height: fraction(control.zone.height, frame.height),
    };
    return {
      id: `c${index + 1}`,
      type: control.type,
      ...(control.dpad && { dpad: true }),
      size: Math.round(between((control.width / baseSize(control)) * 100, 60, 160) / 5) * 5,
      x: fraction(control.x, frame.width),
      y: fraction(control.y, frame.height),
      ...(keep && { action: control.action }),
      ...(keep && icon && { icon }),
      ...(zone && { float: true, zone }),
    };
  });
  return { controls, groups: [], next: controls.length + 1 };
}

/**
 * A design has one set of controls for both shapes, so it starts from the one for upright: saved from the set that
 * stands in sideways, it would leave out upright what that one leaves out.
 */
function uprightInputs(inputs: Inputs): Inputs {
  const gameplay = inputs.controls?.gameplay;
  if (!gameplay?.landscape) return inputs;
  return { ...inputs, controls: { ...inputs.controls, gameplay: { ...gameplay, landscape: undefined } } };
}

/**
 * A game's controls as the host draws them on a screen of this size, with a layout applied if one is given: the real
 * overlay is drawn once off screen and measured, so the editor starts from exactly what play shows.
 */
/**
 * Whether the designer can draw this game's gameplay controls: a pointer set has no place in a design of sticks and
 * buttons, so saving one would replace the game's own touch input.
 */
export function designerFits(inputs: Inputs): boolean {
  return inputs.controls?.gameplay?.kind !== 'pointer';
}

/** Whether play puts a stick or a button of the game on the screen, as the host picks them. */
export function hasDrawnControls({ actions, controls }: Inputs): boolean {
  const set = controls?.gameplay;
  const sticks = set?.layout !== 'tap' && (set?.stick || (set?.layout === 'two-stick' && set.secondStick));
  if (controls) return Boolean(sticks || set?.buttons.length);
  return Object.values(actions).some((kind) => kind === 'stick' || kind === 'button');
}

export function designFromHost(
  inputs: Inputs,
  layout: ControllerLayout | undefined,
  frame: Frame,
  keep: boolean,
  side: 'left' | 'right' = 'right',
) {
  const host = document.createElement('div');
  Object.assign(host.style, {
    position: 'fixed',
    left: `${-frame.width - 100}px`,
    top: '0',
    width: `${frame.width}px`,
    height: `${frame.height}px`,
    visibility: 'hidden',
    pointerEvents: 'none',
  });
  const layer = document.createElement('div');
  host.append(layer);
  document.body.append(host);
  const overlay = new TouchOverlay({
    layer,
    inputs: uprightInputs(inputs),
    /* The touch mode play starts in (host frame.ts): two sticks once a game declares more than one. */
    touch: Object.values(inputs.actions).filter((kind) => kind === 'stick').length > 1 ? 'two-stick' : 'stick',
    playerIndex: 0,
    coarsePointer: () => true,
    onFrame: () => undefined,
  });
  try {
    overlay.setTouchSide(side);
    overlay.setOnScreenControls('show');
    overlay.setControllerLayout(layout);
    const origin = layer.getBoundingClientRect();
    const zones = new Map<string, DOMRect>();
    for (const child of layer.children)
      if (child instanceof HTMLElement && child.dataset.ogmStickZone)
        zones.set(child.dataset.ogmStickZone, child.getBoundingClientRect());
    const drawn: DrawnControl[] = [];
    for (const child of layer.children) {
      if (!(child instanceof HTMLElement)) continue;
      const action = child.dataset.stick ?? child.dataset.action;
      if (!action) continue;
      const type = child.dataset.stick !== undefined ? 'stick' : 'button';
      const box = child.getBoundingClientRect();
      const zone = type === 'stick' ? zones.get(action) : undefined;
      drawn.push({
        type,
        action,
        ...(child.dataset.dpad !== undefined && { dpad: true }),
        icon: child.querySelector<HTMLElement>('[data-icon]')?.dataset.icon,
        x: box.left - origin.left + box.width / 2,
        y: box.top - origin.top + box.height / 2,
        width: box.width,
        ...(zone && {
          zone: { left: zone.left - origin.left, top: zone.top - origin.top, width: zone.width, height: zone.height },
        }),
      });
    }
    /* Sticks first, as the editor lists them; the host drew at most what a design holds. */
    const sticks = drawn.filter((control) => control.type === 'stick').slice(0, DESIGN_LIMITS.stick);
    const buttons = drawn.filter((control) => control.type === 'button').slice(0, DESIGN_LIMITS.button);
    return designFromDrawn([...sticks, ...buttons], frame, keep);
  } finally {
    overlay.dispose();
    host.remove();
  }
}
