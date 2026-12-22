import { useEffect } from 'react';

import type { EditorCategory } from '@ogm/contracts/browser';

import { ArenaProperties } from '../properties/ArenaProperties';
import { EntityProperties } from '../properties/EntityProperties';
import { PieceProperties } from '../properties/PieceProperties';
import { useEditorShell, type EditorThing } from '../shell';
import { useScenePieces } from '../tools/scene-things';

/** The picked thing: one the creator placed in the arena, one of the design's own, or a piece of the open map scene. */
export default function Properties({ category, thing }: { category: EditorCategory; thing: EditorThing }) {
  const { editor, openProperties } = useEditorShell();
  const { arena, session } = editor;
  const pieces = useScenePieces();
  /* A tile that was moved goes by another unit, so a scene shows the piece that is selected now. */
  const piece = pieces?.selection[0];
  const placement = arena?.layout.find(({ id }) => id === thing.id);
  const entity = session.doc.entities[thing.id];
  const gone = pieces ? !piece : !placement && !entity;
  useEffect(() => {
    if (gone) openProperties(undefined);
  }, [gone, openProperties]);
  if (pieces) return piece === undefined ? null : <PieceProperties pieces={pieces} unit={piece} />;
  /* Each thing has its own rows, so a value that is still moving is saved for the thing it was moved on. */
  if (arena && placement)
    return <ArenaProperties key={placement.id} category={category} arena={arena} placement={placement} />;
  return entity ? <EntityProperties key={entity.id} entity={entity} /> : null;
}
