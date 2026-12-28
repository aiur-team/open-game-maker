import type { ControlDecl, DesignDoc, EditorCommand, EditorPreset } from '@ogm/contracts/browser';

import type { Hd2dReport } from '../frame';
import { sameDoc, shaftWeathers, slidersFor, TABS, type Hd2dDoc } from '../hd2d/controls';

type Docs = Readonly<Record<string, Hd2dDoc>>;

/** The light of the running scene: the control that keeps it, its name there, and the light the build gives it. */
export type Light = { control: string; scene: string; base: Hd2dDoc };

/** What a look keeps besides values: a part laid over any scene (the game's own), or whole scenes (a saved one). */
export type LookPreset = Pick<EditorPreset, 'values' | 'hd2d'> & { lights?: Docs };

/** Undefined for a scene whose light the design can't keep: nothing here would be saved. */
export function lightOf(controls: readonly ControlDecl[], report?: Hd2dReport): Light | undefined {
  const control = controls.find(({ widget, scope }) => widget.kind === 'hd2d' && scope === 'global');
  if (!control || !report?.id || !report.doc) return undefined;
  return { control: control.id, scene: report.id, base: (report.base ?? report.doc) as Hd2dDoc };
}

const docsIn = (doc: DesignDoc, { control }: Light) => (doc.globals[control] ?? {}) as Docs;
const ofScene = (docs: Docs, { scene }: Light) => (Object.hasOwn(docs, scene) ? docs[scene] : undefined);

/** The light a design has for the scene. */
export const lightIn = (doc: DesignDoc, light: Light): Hd2dDoc => ofScene(docsIn(doc, light), light) ?? light.base;
/** The same for a value of the control, such as the one Compare shows. */
export const lightFrom = (value: unknown, light: Light): Hd2dDoc => ofScene((value ?? {}) as Docs, light) ?? light.base;

/** Gives the scene a light. The build's own is kept by keeping none. */
export function lightCommand(doc: DesignDoc, light: Light, next: Hd2dDoc): EditorCommand {
  const others = { ...docsIn(doc, light) };
  delete others[light.scene];
  const value = sameDoc(next, light.base) ? others : { ...others, [light.scene]: next };
  return { op: 'set', control: light.control, targets: 'global', value };
}

/** The light a preset gives the scene, or undefined for one that leaves it as it is. */
export function presetLight(doc: DesignDoc, light: Light, { hd2d, lights }: LookPreset): Hd2dDoc | undefined {
  if (lights) return ofScene(lights, light);
  return isPart(hd2d) ? (laidOver(lightIn(doc, light), hd2d) as Hd2dDoc) : undefined;
}

type Part = Record<string, unknown>;
const isPart = (value: unknown): value is Part => typeof value === 'object' && value !== null && !Array.isArray(value);

function laidOver(under: Part, part: Part): Part {
  const merged = { ...under };
  for (const [key, value] of Object.entries(part)) {
    const below = merged[key];
    merged[key] = isPart(value) && isPart(below) ? laidOver(below, value) : value;
  }
  return merged;
}

/** What the panel shows of a light. Two that read the same here may still differ in what they leave to a default. */
const readings = (doc: Hd2dDoc) => [
  ...TABS.flatMap(({ id }) => slidersFor(id, doc).map((slider) => [slider.id, slider.value])),
  [Boolean(doc.lighting.shafts), Boolean(doc.lighting.clouds), doc.focus.mode, shaftWeathers(doc)],
];
export const readsAs = (a: Hd2dDoc, b: Hd2dDoc) => sameDoc(readings(a), readings(b));
