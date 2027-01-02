import { GlassDevControl, GlassDevControlGroup } from '../../../components/glass';
import type { ArenaControls } from '../arena';
import { ControlWidget } from '../fields/ControlWidget';
import { EditorIcon, useEditorShell } from '../shell';
import type { TestValues } from '../test-values';
import { countAsSlider } from './control-inputs';
import { keepInputKeys } from './keys';
import './test-rows.css';

const kinds = new Set(['toggle', 'slider', 'count', 'choice']);
/** The three a game may name in every editor. */
const icons: Record<string, 'safe' | 'still' | 'unseen' | undefined> = {
  'test.safe': 'safe',
  'test.still': 'still',
  'test.unseen': 'unseen',
};

/** The values of the running build that a row can show. */
export const testRows = (arena?: ArenaControls) =>
  arena?.tests.declared.filter(({ widget }) => kinds.has(widget.kind)) ?? [];

export function TestRow({ value }: { value: TestValues['declared'][number] }) {
  const { arena, session } = useEditorShell().editor;
  if (!arena) return null;
  const icon = icons[value.id];
  return (
    <GlassDevControl label={value.label} icon={icon ? <EditorIcon name={icon} size={18} /> : undefined}>
      <ControlWidget
        context={countAsSlider({
          control: { ...value, scope: 'global', path: '' },
          targets: 'global',
          value: arena.tests.values[value.id],
          scopeLabel: '',
        })}
        sliderState={{}}
        disabled={session.readOnly || arena.recoveryRequired}
        onCommand={(command) => command.op === 'set' && arena.tests.set(value.id, command.value)}
      />
    </GlassDevControl>
  );
}

/** "Only this test" (prototypes/ui/editor-test-switches): what the running build lets a person switch on for a try. */
export function TestRows() {
  const rows = testRows(useEditorShell().editor.arena);
  if (!rows.length) return null;
  return (
    <div className="set" onKeyDown={keepInputKeys}>
      <GlassDevControlGroup label="Only this test" showLabel={false}>
        <h3 className="cap">Only this test</h3>
        <div className="only">
          {rows.map((value) => (
            <TestRow key={value.id} value={value} />
          ))}
        </div>
      </GlassDevControlGroup>
    </div>
  );
}
