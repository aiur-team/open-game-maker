import { useRef, type ReactNode } from 'react';

import { CONTROLLER_CONTROL, readControllerLayout, type ControllerLayout } from '@ogm/contracts/browser';

import { ControllerDesigner, useViewport } from '../../controller-editor/designer/ControllerDesigner';
import { DesignSourceRow } from '../../controller-editor/designer/DesignSourceRow';
import type { Frame } from '../../controller-editor/designer/design-model';
import { useControllerDesign } from '../../controller-editor/designer/useControllerDesign';
import { useEditorShell } from '../shell';
import { isSame } from './control-inputs';

/* On a computer the window has no phone's shape: a place made in it would be another one on a phone. */
const PHONE: Frame = { width: 844, height: 390 };

/**
 * The designer from a player's Menu > Controls, for the layout every player of the game starts with (core #3402). It is
 * one of the game's settings: Undo, Revert and Save as default work on it, and a player's own layout goes on top.
 */
export function DefaultControls(): ReactNode {
  const { editor, gameId, size } = useEditorShell();
  const { manifest, session, onCommands } = editor;
  const { id, label } = CONTROLLER_CONTROL;
  const viewport = useViewport();
  const stored = session.doc.globals[id];
  /* Saved, it comes back as another object with its keys in another order. The canvas starts again only on a real change. */
  const held = useRef<ControllerLayout>(undefined);
  if (!isSame(stored ?? undefined, held.current))
    held.current = readControllerLayout(stored) && (stored as ControllerLayout);
  const frame = size === 'desktop' ? PHONE : viewport;
  const design = useControllerDesign({
    inputs: manifest.inputs,
    gameId,
    value: held.current,
    onChange: (layout) => {
      held.current = layout;
      onCommands(() => [{ op: 'set', control: id, targets: 'global', value: layout ?? null }], label);
    },
    frame,
  });
  return (
    <>
      <DesignSourceRow
        material="card"
        game={{ id: gameId, title: manifest.title }}
        saved={held.current !== undefined}
        onChange={(source) => void design.choose(source)}
      />
      <ControllerDesigner
        key={design.seedKey}
        inputs={manifest.inputs}
        seed={design.seed}
        frame={frame}
        onSave={design.save}
      />
    </>
  );
}
