import { GlassDevSwatches } from '../../../components/glass';
import { useSuggested } from '../chat-context/show-request';
import { AssetField } from '../fields/AssetField';
import type { ControlContext } from '../control-context';
import { ControlWidget } from '../fields/ControlWidget';
import { countAsSlider } from './control-inputs';
import { CurveInput } from './CurveInput';
import { InstanceCountRow } from './InstanceCountRow';
import { useLinkedDraft } from './linked-draft';
import { SettingFrame, type SettingRowProps, type SliderState } from './SettingFrame';
import { TableSetting } from './TableInput';

/** One of the game's declared settings. */
export function SettingRow({ shipped, ...props }: SettingRowProps) {
  const { control, targets } = props.context;
  const { widget } = control;
  const counts = widget.kind === 'count' && widget.semantics === 'instances' && targets !== 'global';
  if (widget.kind === 'curve') return <CurveInput {...props} shipped={shipped} />;
  if (widget.kind === 'table') return <TableSetting {...props} shipped={shipped} />;
  return counts ? <InstanceCountRow {...props} /> : <ValueRow {...props} />;
}

function ValueRow({ context, disabled, ...frame }: SettingRowProps) {
  const { kind } = context.control.widget;
  const { draft, was, move, pick, row } = useLinkedDraft(
    context,
    kind === 'text' || kind === 'color' ? 1_000 : undefined,
  );
  const shown = frame.compared ?? draft;
  const suggested = useSuggested(context.control.id, shown ? shown.value : context.value);
  const input = (slider: SliderState) => (
    <ValueInput
      context={shown ? { ...context, value: shown.value } : context}
      slider={slider}
      suggested={suggested}
      disabled={disabled || frame.compared !== undefined}
      move={move}
      pick={(value) => (value === undefined ? frame.onReset?.() : pick(value))}
    />
  );
  const { changed } = frame;
  return (
    <SettingFrame context={context} {...frame} {...row}>
      {kind === 'slider' || kind === 'count'
        ? (reset) => input({ changed, reset, ...(typeof was === 'number' && { was }) })
        : input({ changed })}
    </SettingFrame>
  );
}

function ValueInput({
  context,
  slider,
  suggested,
  disabled,
  move,
  pick,
}: {
  context: ControlContext;
  slider: SliderState;
  suggested?: unknown;
  disabled?: boolean;
  /** A step on the way to the value the creator wants. */
  move(value: unknown): void;
  /** A whole value. A catalogue pick that is taken away is `undefined`. */
  pick(value: unknown): void;
}) {
  const { control, value } = context;
  const { id, label, widget } = control;
  if (widget.kind === 'asset') {
    const field = { ...widget, id, label, default: control.default };
    return <AssetField field={field} value={value} onChange={pick} disabled={disabled} />;
  }
  if (widget.kind === 'color' && widget.palette?.length) {
    const options = widget.palette.map((color) => ({
      value: color,
      label: `${label}: ${color}`,
      color,
      suggested: color === suggested,
    }));
    const picked = typeof value === 'string' ? value : undefined;
    return <GlassDevSwatches label={label} value={picked} options={options} onValueChange={pick} disabled={disabled} />;
  }
  const change = widget.kind === 'toggle' || widget.kind === 'choice' ? pick : move;
  return (
    <ControlWidget
      context={countAsSlider(context)}
      sliderState={slider}
      suggested={suggested}
      disabled={disabled}
      onCommand={(command) => command.op === 'set' && change(command.value)}
    />
  );
}
