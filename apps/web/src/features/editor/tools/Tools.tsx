import { GlassBoardButton } from '../../../components/glass';
import { useCanvasView } from '../canvas-view';
import { emptyHand } from '../place/placing';
import { EDITOR_TOOLS, EditorIcon, useEditorShell } from '../shell';
import { usePlacedThings } from './placed-things';

/** The four tools. In a category without a canvas there is only something for Hand to do. */
export function Tools() {
  const { category, editor, openProperties, setTool, tool } = useEditorShell();
  const { thing } = usePlacedThings();
  const overTrash = useCanvasView((view) => view.overTrash);
  const choose = (id: string) => {
    emptyHand();
    editor.arena?.disarm();
    setTool(id);
    const { selection } = editor.session;
    const selected = selection.length === 1 ? thing(selection[0]) : undefined;
    if (id === 'edit' && selected) openProperties({ id: selected.id, label: selected.label });
  };
  return EDITOR_TOOLS.map(({ id, label }) => (
    <GlassBoardButton
      key={id}
      className="pick"
      data-editor-tool={id}
      aria-label={label}
      aria-pressed={id === tool || (id === 'trash' && overTrash)}
      disabled={id !== 'hand' && !category?.canvas}
      onClick={() => choose(id)}
    >
      <EditorIcon name={id} />
    </GlassBoardButton>
  ));
}
