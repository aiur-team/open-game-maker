import { isEmptyScene, type EditorField } from '@ogm/contracts/browser';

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

/** Whether nothing is on a scene yet: on its canvas once that is known here, before that in its newest revision. */
export const isBlank = ({ empty }: Pick<ListedScene, 'empty'>, { drawing }: SceneWork) =>
  drawing ? isEmptyScene(drawing.history.present) : empty === true;

/**
 * Why the game refuses a scene, as far as that still goes for its canvas. The game checks a scene each time it is saved,
 * so once the canvas has gone on since, what it refused may be gone.
 */
export function refusedNow(refused: string | undefined, { rev }: Pick<ListedScene, 'rev'>, work: SceneWork) {
  const current = isDrawingSaved(work) && (work.drawing?.rev ?? 0) <= rev;
  return refused === undefined || current ? refused : 'not checked yet';
}
