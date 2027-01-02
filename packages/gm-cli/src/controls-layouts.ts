import { diamondPlaces, rowSide } from '@gm/host';
import type { ControlSet } from '@ogm/contracts';
import { gameManifestSchema } from '@ogm/contracts/game';
import { askedControls } from '@ogm/contracts/input';

import type { GmContext } from './command.js';
import { checkControls } from './controls-check.js';
import { knownSharedPlaces } from './controls-known.js';
import { checkedInputs } from './controls-manifest.js';

type Button = ControlSet['buttons'][number];

export interface PlannedSet {
  set: string;
  /** The set whose layout this one shows; its own name when it brings a new one. */
  layout: string;
  left: string;
  buttons: { action: string; place: string }[];
  /** What changes on the screen compared with `gameplay`, apart from buttons that disappear. */
  differs: string[];
}

export interface ControlsPlan {
  sets: PlannedSet[];
  warnings: string[];
  /** Places that two sets give to different actions; each fails the check. */
  shared: string[];
}

interface Drawn {
  name: string;
  left: string;
  diamond: boolean;
  places: { button: Button; place: string }[];
  /** The set this one stands in for on a sideways screen, or rearranges for another screen size. */
  variantOf?: string;
}

/** `gameplay-small` is `gameplay` rearranged for a small screen; any other name is a screen of its own. */
const SIZE_SUFFIX = /-(?:small|low|wide|tall|portrait|landscape)$/u;

/** Where the host draws each button of a set. */
function placesOf(set: ControlSet): Drawn['places'] {
  const sided = set.layout === 'tap' && set.buttons.some((button) => button.side);
  /* A sided set lines its buttons up at the edges, each side counting from its own edge; slotted ones join the cluster. */
  const rows = sided ? set.buttons.filter((button) => rowSide(button)) : [];
  const right = rows.filter((button) => rowSide(button) === 'right').length;
  const sides = { left: 0, right: 0 };
  const rowPlaces = rows.map((button) => {
    const side = rowSide(button)!;
    const index = sides[side]++;
    return { button, place: `${side} edge ${side === 'left' ? index + 1 : right - index}` };
  });
  const rest = set.buttons.filter((button) => !rows.includes(button));
  const diamond = diamondPlaces(
    rest.map((button) => [button.action, button] as const),
    set,
  );
  let index = 0;
  /* A second stick on the cluster's side lifts the cluster above it, so those slots are other places. */
  const cluster = set.layout === 'two-stick' && set.secondStick ? 'cluster over stick' : 'cluster';
  const placed = rest.map((button) => {
    if (button.position === 'mid-left' || button.position === 'mid-right') return { button, place: button.position };
    index += 1;
    if (button.position) return { button, place: button.position };
    return { button, place: diamond ? diamond.shift()!.slot : `${cluster} ${index}` };
  });
  return [...rowPlaces, ...placed];
}

/** The left side as a player sees it. A set named `menu` never floats its stick (packages/host overlay). */
function leftOf(name: string, set: ControlSet): string {
  if (!set.stick) return 'none';
  if (set.layout === 'dpad') return 'dpad';
  const fixed = name === 'menu' || set.stickMode === 'fixed' ? 'fixed ' : '';
  return `${fixed}${set.layout}${set.secondStickMode === 'floating' ? ' floating aim' : ''}`;
}

const actionsOf = (set: Drawn) =>
  set.places
    .map(({ button }) => button.action)
    .sort()
    .join();

/**
 * Whether every control of `inner` stands where `outer` has one, so nothing moves between them. The diamond is one
 * picture whichever of its slots a set fills.
 */
const fits = (inner: Drawn, outer: Drawn) =>
  inner.left === outer.left &&
  inner.places.every(
    ({ button, place }) =>
      outer.places.some((other) => other.place === place) || (inner.diamond && outer.diamond && !button.position),
  );

/** The set that shows each set's layout: `gameplay` where it can, else the fullest set of the same picture. */
function layoutOwners(sets: Drawn[]): Map<string, string> {
  const main = sets.filter((set) => !set.variantOf);
  const roots = main.filter((set, index) =>
    main.every((other, at) => other === set || !fits(set, other) || (fits(other, set) && index < at)),
  );
  const home = main.find((set) => set.name === 'gameplay');
  const homeRoot = home && roots.find((root) => fits(home, root));
  const owners = new Map<string, string>();
  for (const set of main) {
    const root = homeRoot && fits(set, homeRoot) ? homeRoot : roots.find((candidate) => fits(set, candidate))!;
    owners.set(set.name, root === homeRoot ? 'gameplay' : root.name);
  }
  for (const set of sets) if (set.variantOf) owners.set(set.name, owners.get(set.variantOf) ?? set.variantOf);
  return owners;
}

function tooManyLayouts(sets: Drawn[], owners: Map<string, string>): string[] {
  const groups = new Map<string, string[]>();
  for (const { name, variantOf } of sets) {
    if (variantOf) continue;
    const owner = owners.get(name)!;
    groups.set(owner, [...(groups.get(owner) ?? []), name]);
  }
  if (groups.size <= 2) return [];
  const others = [...groups.keys()].filter((name) => name !== 'gameplay');
  /* The shared menu layout to keep: the one called menu, else one that moves a cursor, else the one most sets use. */
  const steers = (name: string) =>
    sets.some((set) => set.name === name && set.left !== 'none' && set.places.length > 0);
  const worth = (name: string) =>
    (groups.get(name)!.includes('menu') ? 1000 : 0) + (steers(name) ? 100 : 0) + groups.get(name)!.length;
  const kept = others.reduce((best, name) => (worth(name) > worth(best) ? name : best));
  const moved = others
    .filter((name) => name !== kept)
    .flatMap((name) => [name, ...groups.get(name)!.filter((set) => set !== name)]);
  const listed = [...groups].map(([name, members]) => {
    const also = members.filter((member) => member !== name);
    return also.length ? `${name} (also ${also.join(', ')})` : name;
  });
  return [
    `${groups.size} different controller layouts, and a game needs at most two: ${listed.join('; ')}. Smallest merge: keep ${groups.has('gameplay') ? 'gameplay and ' : ''}${kept}, and move ${moved.join(', ')} to one of them`,
  ];
}

const isRole = (role: 'confirm' | 'back') => (button: Button) => button.icon === role || button.action === role;

/**
 * One place, one action, in every set: a player tapping a button in a hurry as the set changes must not press another
 * one in its spot (5 of 5 rounds at 0.3 s, #4927). A set may leave a place empty.
 */
function sharedPlaces(sets: Drawn[]): string[] {
  const at = new Map<string, Map<string, string[]>>();
  for (const { name, places } of sets)
    for (const { button, place } of places) {
      const actions = at.get(place) ?? new Map<string, string[]>();
      actions.set(button.action, [...(actions.get(button.action) ?? []), name]);
      at.set(place, actions);
    }
  return [...at]
    .filter(([, actions]) => actions.size > 1)
    .map(
      ([place, actions]) =>
        `${place} holds ${[...actions].map(([action, names]) => `${action} in ${names.join(', ')}`).join(' and ')}: keep each button's place in every set, or leave it empty`,
    );
}

function movedActions(sets: Drawn[]): string[] {
  const main = sets.filter((set) => !set.variantOf);
  const home = main.find((set) => set.name === 'gameplay')?.places ?? [];
  const mainButton = (
    home.find(({ button }) => button.primary) ??
    home.find(({ place }) => place === 'bottom') ??
    home.find(({ button }) => !button.position && button.side !== 'left')
  )?.button;
  const told = (what: string, matches: (button: Button) => boolean): string[] => {
    const where = new Map<string, string[]>();
    for (const set of main) {
      const place = set.places.find(({ button }) => matches(button))?.place;
      if (place) where.set(place, [...(where.get(place) ?? []), set.name]);
    }
    if (where.size < 2) return [];
    return [
      `${what} changes place: ${[...where].map(([place, names]) => `${place} in ${names.join(', ')}`).join('; ')}`,
    ];
  };
  return [
    ...told('confirm', isRole('confirm')),
    ...told('back', isRole('back')),
    ...(mainButton && !isRole('confirm')(mainButton) && !isRole('back')(mainButton)
      ? told(`main action ${mainButton.action}`, (button) => button.action === mainButton.action)
      : []),
  ];
}

function outsideDiamond(name: string, set: ControlSet): string[] {
  if (set.buttons.length < 2) return [];
  if (set.buttonLayout === 'diamond') {
    const outside = set.buttons.filter((button) => button.position).map((button) => button.action);
    return outside.length > 1
      ? [`${name}: ${outside.length} buttons outside the diamond (${outside.join(', ')}); at most one extra`]
      : [];
  }
  const steers = (button: Button) =>
    button.side === 'left' && [button.action, button.icon].some((name) => /^(?:left|right|up|down)$/u.test(name));
  const directions = set.buttons.filter(steers).map((button) => button.action);
  const rest = set.buttons.filter((button) => !steers(button));
  /* A button already pinned elsewhere is the first to stay outside. */
  const queue = [...rest.filter((button) => !button.position), ...rest.filter((button) => button.position)];
  const slots = new Map<string, string>();
  const take = (slot: string, button: Button | undefined) => {
    if (!button) return;
    slots.set(button.action, slot);
    queue.splice(queue.indexOf(button), 1);
  };
  const back = queue.find(isRole('back'));
  take('bottom', queue.find(isRole('confirm')) ?? queue.find((button) => button !== back));
  take('right', back);
  for (const slot of ['bottom', 'right', 'left', 'top']) if (![...slots.values()].includes(slot)) take(slot, queue[0]);
  const fitted = [...slots].map(([action, slot]) => `${action} ${slot}`).join(', ');
  return [
    `${name}: buttons are not in the standard diamond${fitted && `; with buttonLayout "diamond" these fit: ${fitted}`}${
      directions.length ? `; put ${directions.join(', ')} on a D-pad` : ''
    }${
      queue[0]
        ? `; ${queue[0].action} is a fifth: drop it, merge it by context, move it to a menu, or make it the one extra button (position)`
        : ''
    }`,
  ];
}

function differences(set: Drawn, home: Drawn | undefined): string[] {
  if (!home || set === home) return [];
  const differs = set.left === home.left ? [] : [`left side ${set.left}`];
  for (const { button, place } of set.places) {
    const before = home.places.find((other) => other.button.action === button.action)?.place;
    if (before && before !== place) differs.push(`${button.action} ${before} -> ${place}`);
    else if (!before && !home.places.some((other) => other.place === place))
      differs.push(`${button.action} at ${place}`);
  }
  return differs;
}

/** Shared places among the sets a player can meet one after another: those for upright, and those for sideways. */
function sharedByShape(controls: Record<string, ControlSet>, drawn: Drawn[]): string[] {
  const shapes = [false, true].map((landscape) => {
    const sets = new Set(Object.values(askedControls(controls, landscape)));
    return sharedPlaces(drawn.filter(({ name }) => sets.has(controls[name]!)));
  });
  return [...new Set(shapes.flat())];
}

/** Group a game's control sets by the layout a player sees, and say where they drift from one layout per game. */
export function planControls(controls: Record<string, ControlSet>): ControlsPlan {
  const drawn = Object.entries(controls)
    .filter(([, set]) => set.kind !== 'pointer' && (set.stick || set.buttons.length))
    .map(([name, set]): Drawn => ({
      name,
      left: leftOf(name, set),
      diamond: set.buttonLayout === 'diamond',
      places: placesOf(set),
    }));
  for (const set of drawn)
    set.variantOf = drawn.find(
      (other) =>
        controls[other.name]!.landscape === set.name ||
        (SIZE_SUFFIX.test(set.name) &&
          set.name.replace(SIZE_SUFFIX, '') === other.name &&
          other.left === set.left &&
          actionsOf(other) === actionsOf(set)),
    )?.name;
  const owners = layoutOwners(drawn);
  const home = drawn.find((set) => set.name === 'gameplay');
  return {
    sets: drawn.map((set) => ({
      set: set.name,
      layout: owners.get(set.name)!,
      left: set.left,
      buttons: set.places.map(({ button, place }) => ({ action: button.action, place })),
      differs: differences(set, home),
    })),
    warnings: [
      ...tooManyLayouts(drawn, owners),
      ...movedActions(drawn),
      ...drawn.flatMap(({ name }) => outsideDiamond(name, controls[name]!)),
    ],
    shared: sharedByShape(controls, drawn),
  };
}

/** Check a game's controls and print what is wrong, unless the caller prints JSON. Only errors fail a check. */
export function reportControls(
  ctx: Pick<GmContext, 'json' | 'err'>,
  game: string,
): ControlsPlan & { errors: string[]; known: string[] } {
  const errors = checkControls(game);
  let plan: ControlsPlan = { sets: [], warnings: [], shared: [] };
  try {
    const { inputs, note } = checkedInputs(game);
    plan = planControls(gameManifestSchema.shape.inputs.parse(inputs).controls ?? {});
    if (note) plan.warnings.unshift(note);
  } catch {
    /* checkControls has reported the manifest. */
  }
  let reason: string | undefined;
  try {
    reason = plan.shared.length ? knownSharedPlaces(game) : undefined;
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  }
  /* A named exception keeps the shared places in the report, marked known, without failing the check. */
  const known = reason ? plan.shared.map((place) => `known (${reason}): ${place}`) : [];
  if (!reason) errors.push(...plan.shared);
  if (!ctx.json) [...errors, ...known, ...plan.warnings.map((warning) => `warning: ${warning}`)].forEach(ctx.err);
  return { errors, known, ...plan };
}

/** The plan as aligned rows: set, the layout it shows, left side, buttons, what differs from the home layout. */
export function planTable(sets: PlannedSet[]): string[] {
  const rows = [
    ['set', 'layout', 'left', 'buttons', 'differs from gameplay'],
    ...sets.map((set) => [
      set.set,
      set.layout,
      set.left,
      set.buttons.map(({ action, place }) => `${action} ${place}`).join(', ') || '-',
      set.differs.join('; ') || '-',
    ]),
  ];
  const widths = rows[0]!.map((_, column) => Math.max(...rows.map((row) => row[column]!.length)));
  return rows.map((row) =>
    row
      .map((cell, column) => cell.padEnd(widths[column]!))
      .join('  ')
      .trimEnd(),
  );
}
