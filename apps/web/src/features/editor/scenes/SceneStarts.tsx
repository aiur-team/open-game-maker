import { useState } from 'react';

import type { EditorCategory, EditorStarts } from '@ogm/contracts/browser';

import { GlassEditorShapes, GlassInput } from '../../../components/glass';
import { startTiles, type Start } from './start-scene';

/** The name of a new scene and what it starts from. Picking one makes the scene. */
export function SceneStarts({
  category,
  starts,
  disabled,
  onStart,
}: {
  category: EditorCategory;
  starts: EditorStarts;
  disabled: boolean;
  onStart(start: Start): void;
}) {
  const [name, setName] = useState('');
  return (
    <div className="set scene-name">
      <GlassInput
        aria-label="Scene name"
        placeholder="Scene name"
        maxLength={60}
        value={name}
        onChange={({ currentTarget }) => setName(currentTarget.value)}
      />
      <GlassEditorShapes
        shapes={starts.shapes}
        disabled={disabled}
        onPick={(id) => {
          const shape = starts.shapes.find((one) => one.id === id);
          const { fields } = starts;
          onStart({
            name: name.trim(),
            ...(shape && {
              shape: { rows: shape.rows, tiles: startTiles(category, starts), ...(fields && { fields }) },
            }),
          });
        }}
      />
    </div>
  );
}
