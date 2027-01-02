import { GlassBoardButton } from '../../../components/glass';
import { useCanvasView } from '../canvas-view';
import { emptyHand } from '../place/placing';
import { usePlaceTarget } from '../place/target';
import { useCatalogueOpen } from '../place/catalogue-open';
import { EDITOR_TOOLS, EditorIcon, useEditorShell } from '../shell';
import { setAdding, useAdding } from './adding';
import { seeHome } from './hand';
import { usePlacedThings } from './placed-things';

/** The four tools. In a category without a canvas there is only something for Hand to do. */
export function Tools() {
  const { category, editor, openProperties, setTool, tool } = useEditorShell();
  const { selection, thing } = usePlacedThings();
  const overTrash = useCanvasView((view) => view.overTrash);
  const adding = useAdding();
  const hasCard = usePlaceTarget()?.card !== undefined;
  const catalogue = useCatalogueOpen();
  const choose = (id: string) => {
    /* A second press on Select, which first puts a card down. */
    setAdding(id === 'select' && tool === 'select' && !hasCard && !adding);
    emptyHand();
    editor.arena?.disarm();
    if (id === 'hand' && tool === 'hand') seeHome();
    setTool(id);
    const selected = selection.length === 1 ? thing(selection[0]) : undefined;
    if (id === 'edit' && selected) openProperties({ id: selected.id, label: selected.label });
  };
  return (
    <>
      {EDITOR_TOOLS.map(({ id, label }) => (
        <GlassBoardButton
          key={id}
          className="pick"
          data-editor-tool={id}
          aria-label={id === 'select' && adding ? 'Select several' : label}
          aria-pressed={id === tool || (id === 'trash' && overTrash)}
          disabled={id !== 'hand' && !category?.canvas}
          onClick={() => choose(id)}
        >
          <EditorIcon name={id === 'select' && adding ? 'several' : id} />
        </GlassBoardButton>
      ))}
      {catalogue.ready ? (
        <GlassBoardButton
          className="pick catalogue"
          aria-label="Catalogue"
          aria-expanded={catalogue.open}
          aria-pressed={catalogue.open}
          onClick={(event) => (catalogue.open ? catalogue.hide() : catalogue.show({ opener: event.currentTarget }))}
        >
          <EditorIcon name="more" />
        </GlassBoardButton>
      ) : null}
    </>
  );
}
