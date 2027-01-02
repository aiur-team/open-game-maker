import { readControllerLayout, type ControllerLayout, type ControlKey, type ControlPlace } from './controller.js';
import { CONTROLLER_CONTROL } from './host-controls.js';

/** The layout the maker of a game saved in its design, if there is one this version can read. */
export function makerLayoutOf(doc: unknown): ControllerLayout | undefined {
  const globals = (doc as { globals?: Record<string, unknown> } | null | undefined)?.globals;
  return readControllerLayout(globals?.[CONTROLLER_CONTROL.id]);
}

type Spot = { x: number; zone?: ControlPlace['zone'] | undefined };

function mirrorSpot<T extends Spot>(spot: T): T {
  const { zone } = spot;
  return { ...spot, x: 1 - spot.x, ...(zone && { zone: { ...zone, x: Math.max(0, 1 - zone.x - zone.width) } }) };
}

const mapPlaces = (
  places: ControllerLayout['portrait'],
  change: (place: ControlPlace, key: ControlKey) => ControlPlace,
) =>
  Object.fromEntries(
    Object.entries(places ?? {}).map(([key, place]) => [key, change(place, key as ControlKey)]),
  ) as NonNullable<ControllerLayout['portrait']>;

/** The layout for a player with the buttons on the left, as the host turns its own controls round. */
function mirrored(layout: ControllerLayout): ControllerLayout {
  const { portrait, landscape, design } = layout;
  return {
    ...layout,
    portrait: mapPlaces(portrait, mirrorSpot),
    landscape: mapPlaces(landscape, mirrorSpot),
    ...(design && {
      design: { ...design, controls: design.controls.map(mirrorSpot), groups: design.groups.map(mirrorSpot) },
    }),
  };
}

/**
 * The layout a player sees: their own on top of the maker's. Upright and sideways count by themselves, and so does each
 * control: where the player placed nothing the maker's place stays, in the size and with the icon the player gave it.
 */
export function layerControllerLayouts(
  own: ControllerLayout | undefined,
  maker: ControllerLayout | undefined,
  side: 'left' | 'right' = 'right',
): ControllerLayout | undefined {
  if (!maker) return own;
  /* Makers place the buttons for the right hand. */
  const theirs = side === 'left' ? mirrored(maker) : maker;
  if (!own) return theirs;
  const places = (shape: 'portrait' | 'landscape') => {
    const other = own[shape === 'portrait' ? 'landscape' : 'portrait'];
    const given = mapPlaces(theirs[shape], (place, key) => {
      const { size, icon } = other?.[key] ?? {};
      return { ...place, ...(size !== undefined && { size }), ...(icon !== undefined && { icon }) };
    });
    return { ...given, ...own[shape] };
  };
  return { ...theirs, ...own, portrait: places('portrait'), landscape: places('landscape') };
}
