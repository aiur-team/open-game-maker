import type { EditorCommand, PlacementResult } from '@ogm/contracts/browser';

import { GlassDevControl, GlassDevControlGroup, GlassDevSwatches } from '../../components/glass/GlassDevPanel';

import type { ControlContext } from './control-context';
import { ControlWidget } from './fields/ControlWidget';
import type { InstanceCountChange } from './instanceCount';

type Props = {
  contexts: readonly ControlContext[];
  changedIds: ReadonlySet<string>;
  onReset(id: string): void;
  onCommand(command: EditorCommand): void;
  onInstanceCount?(change: InstanceCountChange): Promise<PlacementResult>;
};

/** Render controls in their game-declared groups. */
export function DevPanelControls({ contexts, changedIds, onReset, onCommand, onInstanceCount }: Props) {
  const groups = new Map<string, ControlContext[]>();
  for (const context of contexts) {
    const group = context.control.group || 'Tuning';
    groups.set(group, [...(groups.get(group) ?? []), context]);
  }
  return [...groups].map(([group, contexts]) => (
    <GlassDevControlGroup key={group} label={group}>
      {contexts.map((context) => {
        const { control, value } = context;
        const changed = changedIds.has(control.id);
        const reset = changed ? { label: `Reset ${control.label}`, onReset: () => onReset(control.id) } : undefined;
        const slider = control.widget.kind === 'slider' ? { changed, reset } : undefined;
        return (
          <GlassDevControl key={control.id} label={control.label} changed={changed} reset={slider ? undefined : reset}>
            {control.widget.kind === 'color' && control.widget.palette?.length ? (
              <GlassDevSwatches
                label={control.label}
                value={typeof value === 'string' ? value : undefined}
                options={control.widget.palette.map((color) => ({
                  value: color,
                  label: `${control.label}: ${color}`,
                  color,
                }))}
                onValueChange={(color) =>
                  onCommand({ op: 'set', control: control.id, targets: context.targets, value: color })
                }
              />
            ) : (
              <ControlWidget
                context={context}
                onCommand={onCommand}
                onInstanceCount={onInstanceCount}
                sliderState={slider}
              />
            )}
          </GlassDevControl>
        );
      })}
    </GlassDevControlGroup>
  ));
}
