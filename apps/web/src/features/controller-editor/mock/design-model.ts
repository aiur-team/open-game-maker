import type { TouchIcon } from '@ogm/contracts/browser';

/*
 * The round-4 controller design mock (core #3402): the creator builds a controller from an empty canvas by dropping
 * presets on it, then edits each control. Positions are fractions of the phone frame; sizes are fractions of its
 * short side, so a design reads the same in portrait and landscape. Nothing here is saved or played yet.
 */

export type PresetKind = 'single' | 'diamond' | 'gamecube';
export type Zone = { x: number; y: number; width: number; height: number };
export type DesignControl = {
  id: string;
  type: 'button' | 'stick';
  /** Empty by default, sticks included. */
  icon?: TouchIcon;
  /** Percent of the type's base size. */
  size: number;
  /** The game action it sends; none until the creator picks one. */
  action?: string;
  x: number;
  y: number;
  float?: boolean;
  /** Where a floating stick may appear, as fractions of the frame. */
  zone?: Zone;
  group?: string;
};
export type DesignGroup = { id: string; kind: Exclude<PresetKind, 'single'>; x: number; y: number };
export type Design = { controls: DesignControl[]; groups: DesignGroup[]; next: number };
export type Frame = { width: number; height: number };

export const EMPTY_DESIGN: Design = { controls: [], groups: [], next: 1 };

/** Base diameters as a fraction of the frame's short side, near the host's own button and stick sizes. */
export const BASE = { button: 0.14, stick: 0.3 } as const;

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
        delete edited.action;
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

/** One control of a layout to copy: a single button or stick, or a set of four, centred at (x, y). */
export type CloneItem =
  | { kind: 'single'; type: DesignControl['type']; x: number; y: number; size?: number; float?: boolean; zone?: Zone }
  | { kind: Exclude<PresetKind, 'single'>; x: number; y: number };

/** Builds a design from another game's layout: same controls in the same places and sizes, no actions or icons. */
export function cloneDesign(items: CloneItem[], frame: Frame): Design {
  return items.reduce((design, item) => {
    const placed = addPreset(design, item.kind, item.x, item.y, frame);
    if (item.kind !== 'single') return placed;
    const id = placed.controls[placed.controls.length - 1]!.id;
    const patch: Partial<DesignControl> = { type: item.type, size: item.size ?? 100 };
    if (item.float) Object.assign(patch, { float: true, zone: item.zone });
    return editControl(placed, id, patch);
  }, EMPTY_DESIGN);
}

/** List names in placing order, counted per type: Joystick 1, Button 1, Button 2... */
export function controlNames(design: Design): Map<string, string> {
  const count = { button: 0, stick: 0 };
  return new Map(
    design.controls.map((control) => [
      control.id,
      `${control.type === 'stick' ? 'Joystick' : 'Button'} ${++count[control.type]}`,
    ]),
  );
}
