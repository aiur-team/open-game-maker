import type { EditorField, SceneDoc } from '@ogm/contracts/browser';

import { fieldDefaults } from '../fields/EditorFields';
import type { ListedScene } from './scene-api';
import { isDrawingSaved, type SceneWork } from './scene-work';

function fieldNote(field: EditorField, value: unknown): string | undefined {
  const name = field.label.toLowerCase();
  switch (field.kind) {
    case 'choice':
      return field.options.find((option) => option.value === value)?.label;
    case 'tags':
      return field.options
        .filter((option) => Array.isArray(value) && value.includes(option.value))
        .map(({ label }) => label)
        .join(', ');
    case 'range': {
      const [low, high] = Array.isArray(value) ? (value as unknown[]) : field.default;
      return `${name} ${low === high ? low : `${low}–${high}`}${field.unit ?? ''}`;
    }
    case 'slider':
      return field.unit ? `${value}${field.unit}` : `${name} ${value}`;
    case 'toggle':
      return value === true ? field.label : undefined;
    case 'asset':
      return undefined;
  }
}

/** A scene's settings in one line, `Crypt · floors 2–3 · 35%`. The row has room for three, and the board drops the first. */
export function settingsNote(fields: readonly EditorField[] = [], scene: Pick<ListedScene, 'fields'>): string {
  const shown = fieldDefaults(fields, scene.fields);
  return fields
    .slice(-3)
    .map((field) => fieldNote(field, shown[field.id]))
    .filter(Boolean)
    .join(' · ');
}

/** What a draft's row says: that it is one, and why the game keeps it out of the pool. */
export const draftNote = (refused?: string) => (refused === undefined ? 'Draft' : `Draft: ${refused}`);

/** Marks a draft an agent made and no creator has changed since: it waits for the creator to put it in the pool. */
export const agentsOwn = ({ ticket, author }: Pick<ListedScene, 'ticket' | 'author'>) =>
  ticket !== undefined && author.startsWith('agent:') ? 'from an agent' : undefined;

/** Whether nothing is on a scene: no object, and no tile on any layer. */
export const isEmptyScene = ({ layers, objects }: Pick<SceneDoc, 'layers' | 'objects'>): boolean =>
  Object.keys(objects).length === 0 && Object.values(layers).every(({ tiles = {} }) => Object.keys(tiles).length === 0);

/**
 * Why the game refuses a scene, as far as that still goes for its canvas. The game checks a scene each time it is saved,
 * so once the canvas has gone on since, what it refused may be gone.
 */
export function refusedNow(refused: string | undefined, { rev }: Pick<ListedScene, 'rev'>, work: SceneWork) {
  /* The quick look at the drawing says at once what is wrong with it. That it fits is only known once it is saved. */
  if (work.found?.refused !== undefined && work.found.doc === work.drawing?.history.present) return work.found.refused;
  const current = isDrawingSaved(work) && (work.drawing?.rev ?? 0) <= rev;
  return refused === undefined || current ? refused : 'not checked yet';
}
