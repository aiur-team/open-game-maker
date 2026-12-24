import { DPAD_SIZE } from '@gm/host';
import { DESIGN_LIMITS, type DesignControl, type DesignGroup, type ScreenArea } from '@ogm/contracts/browser';

/*
 * The controller designer's model (core #3402): the player builds a controller from presets dropped on a canvas,
 * then edits each control. Positions are fractions of the phone screen, so a design reads the same in portrait and
 * landscape; sizes are percent of the host's own size for each kind, so the canvas draws what play draws.
 */

export type { DesignControl, DesignGroup };
export type PresetKind = 'single' | DesignGroup['kind'];
export type Zone = ScreenArea;
export type Design = { controls: DesignControl[]; groups: DesignGroup[]; next: number };
export type Frame = { width: number; height: number };

export const EMPTY_DESIGN: Design = { controls: [], groups: [], next: 1 };

/** A size of 100 in screen pixels: the host's stick, and a button between its 64px first and 44px other slots. */
export const BASE = { button: 56, stick: 100 } as const;

/** The same for one control: a D-pad has its own size. */
export const baseSize = (control: Pick<DesignControl, 'type' | 'dpad'>) =>
  control.dpad ? DPAD_SIZE : BASE[control.type];

/** How many of each kind a design has. */
export function counts(design: Design): Record<DesignControl['type'], number> {
  const count = { button: 0, stick: 0 };
  for (const control of design.controls) count[control.type] += 1;
  return count;
}

/** Whether a preset still fits in what the host draws: a single button, or a set of four. */
export function canAdd(design: Design, kind: PresetKind): boolean {
  return counts(design).button + (kind === 'single' ? 1 : 4) <= DESIGN_LIMITS.button;
}

/** Whether a control can become `type` without passing the host's limit for that kind. */
export function canBecome(design: Design, id: string, type: DesignControl['type']): boolean {
  const control = design.controls.find((item) => item.id === id);
  if (type === 'stick' && design.controls.some((item) => item.id !== id && item.dpad)) return false;
  return !!control && (control.type === type || counts(design)[type] < DESIGN_LIMITS[type]);
}

/** Whether a control can become the D-pad: the host draws one only as the layout's single stick. */
export function canBecomeDpad(design: Design, id: string): boolean {
  return !design.controls.some((item) => item.id !== id && item.type === 'stick');
}

/* Member offsets from the set's centre, in short-side fractions, with each member's size. The GameCube set has one
   large button with three smaller around it, so its handle sits in the open space below and right of it. */
const SETS: Record<
  DesignGroup['kind'],
  { members: { dx: number; dy: number; size: number }[]; handle: [number, number] }
> = {
  diamond: {
    members: [
      { dx: 0, dy: -0.12, size: 90 },
      { dx: 0.12, dy: 0, size: 90 },
      { dx: 0, dy: 0.12, size: 90 },
      { dx: -0.12, dy: 0, size: 90 },
    ],
    handle: [0, 0],
  },
  gamecube: {
    members: [
      { dx: 0, dy: 0, size: 145 },
      { dx: -0.16, dy: 0.1, size: 80 },
      { dx: 0.16, dy: -0.03, size: 80 },
      { dx: -0.03, dy: -0.16, size: 80 },
    ],
    handle: [0.13, 0.13],
  },
};

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const short = (frame: Frame) => Math.min(frame.width, frame.height);

/** Drops a preset with its centre at (x, y): one blank button, or a set of four blank buttons with a centre handle. */
export function addPreset(design: Design, kind: PresetKind, x: number, y: number, frame: Frame): Design {
  let next = design.next;
  const id = () => `c${next++}`;
  if (kind === 'single') {
    const control: DesignControl = { id: id(), type: 'button', size: 100, x: clamp(x), y: clamp(y) };
    return { ...design, controls: [...design.controls, control], next };
  }
  const set = SETS[kind];
  const group = `g${next++}`;
  const sx = short(frame) / frame.width;
  const sy = short(frame) / frame.height;
  const members = set.members.map((member): DesignControl => ({
    id: id(),
    type: 'button',
    size: member.size,
    x: clamp(x + member.dx * sx),
    y: clamp(y + member.dy * sy),
    group,
  }));
  const handle = { x: clamp(x + set.handle[0] * sx), y: clamp(y + set.handle[1] * sy) };
  return {
    controls: [...design.controls, ...members],
    groups: [...design.groups, { id: group, kind, ...handle }],
    next,
  };
}

/** Moves one control to (x, y). A member of a set moves on its own; its set's handle stays. */
export function moveControl(design: Design, id: string, x: number, y: number): Design {
  return {
    ...design,
    controls: design.controls.map((control) =>
      control.id === id ? { ...control, x: clamp(x), y: clamp(y) } : control,
    ),
  };
}

/** Moves a whole set by its handle to (x, y), keeping every member where it sits relative to the handle. */
export function moveGroup(design: Design, id: string, x: number, y: number): Design {
  const group = design.groups.find((item) => item.id === id);
  if (!group) return design;
  /* One shift for the whole set, limited by its outermost members, so the shape never squashes against an edge. */
  const members = design.controls.filter((control) => control.group === id);
  const xs = [group.x, ...members.map((control) => control.x)];
  const ys = [group.y, ...members.map((control) => control.y)];
  const dx = Math.min(Math.max(x - group.x, -Math.min(...xs)), 1 - Math.max(...xs));
  const dy = Math.min(Math.max(y - group.y, -Math.min(...ys)), 1 - Math.max(...ys));
  return {
    groups: design.groups.map((item) => (item.id === id ? { ...item, x: item.x + dx, y: item.y + dy } : item)),
    controls: design.controls.map((control) =>
      control.group === id ? { ...control, x: control.x + dx, y: control.y + dy } : control,
    ),
    next: design.next,
  };
}

/** Changes a control's settings. Turning a stick back into a button drops its float and area. */
export function editControl(design: Design, id: string, patch: Partial<Omit<DesignControl, 'id' | 'group'>>): Design {
  return {
    ...design,
    controls: design.controls.map((control) => {
      if (control.id !== id) return control;
      const edited = { ...control, ...patch };
      if (patch.type && patch.type !== control.type) {
        /* An action of the old kind can't play on the new one, unless the same change picks one. */
        if (!('action' in patch)) delete edited.action;
        if (patch.type === 'button') {
          delete edited.float;
          delete edited.zone;
        }
      }
      if (patch.float === false) delete edited.zone;
      return edited;
    }),
  };
}

/** Removes a control; a set with no members left loses its handle too. */
export function removeControl(design: Design, id: string): Design {
  const controls = design.controls.filter((control) => control.id !== id);
  return {
    ...design,
    controls,
    groups: design.groups.filter((group) => controls.some((control) => control.group === group.id)),
  };
}

/** The area two corners mark on the canvas, kept inside the frame. */
export function zoneFrom(a: { x: number; y: number }, b: { x: number; y: number }): Zone {
  const x = clamp(Math.min(a.x, b.x));
  const y = clamp(Math.min(a.y, b.y));
  return { x, y, width: clamp(Math.max(a.x, b.x)) - x, height: clamp(Math.max(a.y, b.y)) - y };
}

/** List names in placing order, counted per type: Joystick 1, Button 1, Button 2... (there is only ever one D-pad) */
export function controlNames(design: Design): Map<string, string> {
  const count = { button: 0, stick: 0 };
  return new Map(
    design.controls.map((control) => [
      control.id,
      control.dpad ? 'D-pad' : `${control.type === 'stick' ? 'Joystick' : 'Button'} ${++count[control.type]}`,
    ]),
  );
}
