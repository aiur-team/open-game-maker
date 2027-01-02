import { useState } from 'react';

import { controlContext } from '../control-context';
import { ControlWidget } from '../fields/ControlWidget';
import { useEditorShell } from '../shell';
import { countAsSlider } from './control-inputs';
import { SettingFrame, type SettingRowProps } from './SettingFrame';
import { useDraft } from './use-draft';

/** How many of a thing the design holds. They are added and removed one by one, so the row counts to where it is set. */
export function InstanceCountRow({ context, disabled, ...frame }: SettingRowProps) {
  const { editor, sessionStore } = useEditorShell();
  const { control, prefab = '', targets } = context;
  const [goal, setGoal] = useState<number>();
  const [error, setError] = useState<string>();

  const instances = (): readonly string[] => {
    const { doc } = sessionStore.getState();
    const one = Object.values(doc.entities).find((entity) => entity.prefab === prefab);
    const found = one && controlContext(control, doc, one)?.targets;
    return found && found !== 'global' ? found : [];
  };
  const countTo = async (count: number) => {
    setGoal(count);
    setError(undefined);
    for (let ids = instances(); ids.length !== count;) {
      const direction = ids.length < count ? 1 : -1;
      const result = await editor.onInstanceCount?.({ direction, prefab, targetIds: ids });
      if (!result?.ok) {
        setError(result?.reason ?? 'Instance editing is unavailable.');
        break;
      }
      const now = instances();
      if (now.length === ids.length || sessionStore.getState().error) break;
      ids = now;
    }
    setGoal(undefined);
  };

  const count = targets.length;
  const { draft, move, row } = useDraft({
    isSaved: (value) => value === count,
    save: (value) => void countTo(Number(value)),
  });
  return (
    <>
      <SettingFrame context={context} {...frame} {...row}>
        {(reset) => (
          <ControlWidget
            context={countAsSlider({ ...context, value: draft?.value ?? goal ?? count })}
            sliderState={{ changed: frame.changed, reset }}
            disabled={disabled || goal !== undefined}
            onCommand={(command) => command.op === 'set' && move(command.value)}
          />
        )}
      </SettingFrame>
      {error ? <p role="alert">{error}</p> : null}
    </>
  );
}
