import { useEffect } from 'react';

import type { EditorCategory } from '@ogm/contracts/browser';

import { ArenaProperties } from '../properties/ArenaProperties';
import { EntityProperties } from '../properties/EntityProperties';
import { useEditorShell, type EditorThing } from '../shell';

/** The picked thing: one the creator placed in the arena, or one of the design's own. */
export default function Properties({ category, thing }: { category: EditorCategory; thing: EditorThing }) {
  const { editor, openProperties } = useEditorShell();
  const { arena, session } = editor;
  const placement = arena?.layout.find(({ id }) => id === thing.id);
  const entity = session.doc.entities[thing.id];
  const gone = !placement && !entity;
  useEffect(() => {
    if (gone) openProperties(undefined);
  }, [gone, openProperties]);
  if (arena && placement) return <ArenaProperties category={category} arena={arena} placement={placement} />;
  return entity ? <EntityProperties entity={entity} /> : null;
}
