import { useEffect, type ReactNode } from 'react';

import type { EditorAction, EditorCategory, EditorItem } from '@ogm/contracts/browser';

import {
  GlassBoardButton,
  GlassDevAction,
  GlassDevControlGroup,
  GlassDevPanelActions,
} from '../../../components/glass';
import { DevPanelControls } from '../DevPanelControls';
import { Inspector } from '../Inspector';
import { usePanelNavigation } from '../panel-navigation';
import { useEditorShell } from './context';
import { EditorIcon } from './icons';
import type { EditorPanelProps, EditorSlots } from './slots';
import { ToolButtons } from './ToolNav';
import { useEditorControls } from './use-controls';

/*
 * What each slot shows until its own module exists, made of the v1 editor's parts so every control keeps working. A
 * module in `../slots/` takes a slot over; its stand-in goes with the last game or test that shows it.
 */

function Cards({ category, subcategory }: EditorPanelProps<'assets'> | EditorPanelProps<'test'>) {
  const { size, editor } = useEditorShell();
  const { arena } = editor;
  const pick = (item: EditorItem) => {
    if (category.canvas === 'arena' || subcategory.kind === 'test') arena?.select(item);
  };
  return (
    <div className={size === 'desktop' ? 'tiles grid3' : 'tiles tray'}>
      {subcategory.items?.map((item) => (
        <div className="ab-cell" key={item.id}>
          <GlassBoardButton
            className="tile ab-asset"
            aria-label={item.label}
            aria-pressed={arena?.selected === item.id}
            disabled={!arena?.available || arena.playing || arena.recoveryRequired || editor.session.readOnly}
            onClick={() => pick(item)}
          >
            <span className="im">
              <span className="more">
                <EditorIcon name={subcategory.icon ?? category.icon} size={28} />
              </span>
            </span>
            <span className="nm">{item.label}</span>
          </GlassBoardButton>
        </div>
      ))}
    </div>
  );
}

function Test(props: EditorPanelProps<'test'>) {
  const { arena } = useEditorShell().editor;
  const idle = !arena?.active || arena.pending > 0 || arena.recoveryRequired;
  return (
    <>
      <Cards {...props} />
      {arena?.error ? <p role="alert">{arena.error}</p> : null}
      <GlassDevPanelActions
        revertLabel="Reset"
        saveLabel="Test"
        onRevert={() => arena?.reset()}
        onSave={() => arena?.play()}
        revertDisabled={idle}
        saveDisabled={idle || arena?.playing}
      />
    </>
  );
}

function ControlList({ controls, actions = [] }: { controls: readonly string[]; actions?: readonly EditorAction[] }) {
  const { editor } = useEditorShell();
  const list = useEditorControls(controls);
  return (
    <>
      <fieldset className="set" disabled={list.disabled}>
        {list.error ? <p role="alert">{list.error}</p> : null}
        <DevPanelControls
          contexts={list.contexts}
          changedIds={list.changedIds}
          onReset={list.reset}
          onCommand={editor.onCommand}
          onInstanceCount={editor.onInstanceCount}
        />
        {actions.length ? (
          <GlassDevControlGroup label="Actions" showLabel={false}>
            {actions.map(({ id, label }) => (
              <GlassDevAction key={id} disabled={editor.session.readOnly} onClick={() => editor.onPanelAction?.(id)}>
                {label}
              </GlassDevAction>
            ))}
          </GlassDevControlGroup>
        ) : null}
      </fieldset>
      {list.contexts.length ? <GlassDevPanelActions {...list.actions} /> : null}
    </>
  );
}

const Controls = ({ subcategory }: EditorPanelProps<'controls'> | EditorPanelProps<'look'>) => (
  <ControlList controls={subcategory.controls} actions={subcategory.actions} />
);
const Settings = ({ category, grid }: { category: EditorCategory; grid?: ReactNode }) => (
  <>
    <ControlList controls={category.settings?.controls ?? []} actions={category.settings?.actions} />
    {grid}
  </>
);

/** Opens the v1 scene chips over the game while its chip is open. */
function Scenes() {
  const { map, closeMap } = usePanelNavigation();
  useEffect(() => {
    map();
    return closeMap;
    // The workspace makes new handlers on every render; opening and closing follow the chip.
  }, []);
  return null;
}

function Properties() {
  const { controls, editor } = useEditorShell();
  return (
    <Inspector
      doc={editor.session.doc}
      selectedIds={editor.session.selection}
      controls={controls}
      editDisabledReason={editor.designRequestDisabledReason}
      onCommand={editor.onCommand}
      onDelete={editor.onDelete}
      onDuplicate={editor.onDuplicate}
      onInstanceCount={editor.onInstanceCount}
    />
  );
}

const Canvas = () => useEditorShell().editor.canvas;

export const standIns = {
  tools: ToolButtons,
  assets: Cards,
  scenes: Scenes,
  test: Test,
  controls: Controls,
  sound: Controls,
  words: Controls,
  look: Controls,
  settings: Settings,
  properties: Properties,
  canvas: Canvas,
} satisfies Omit<EditorSlots, 'sceneSettings'>;
