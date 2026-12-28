import { GlassDevControl, GlassDevControlGroup } from '../../../components/glass';
import { ControlWidget } from '../Inspector';
import { EditorIcon, useEditorShell } from '../shell';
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

/** "Only this test" (prototypes/ui/editor-test-switches): what the running build lets a person switch on for a try. */
export function TestRows() {
  const { arena, session } = useEditorShell().editor;
  const rows = arena?.tests.declared.filter(({ widget }) => kinds.has(widget.kind)) ?? [];
  if (!arena || !rows.length) return null;
  return (
    <div className="set" onKeyDown={keepInputKeys}>
      <GlassDevControlGroup label="Only this test" showLabel={false}>
        <h3 className="cap">Only this test</h3>
        <div className="only">
          {rows.map((value) => {
            const icon = icons[value.id];
            return (
              <GlassDevControl
                key={value.id}
                label={value.label}
                icon={icon ? <EditorIcon name={icon} size={18} /> : undefined}
              >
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
          })}
        </div>
      </GlassDevControlGroup>
    </div>
  );
}
