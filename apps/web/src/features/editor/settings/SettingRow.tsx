import type { EditorCommand } from '@ogm/contracts/browser';

import { GlassDevSwatches } from '../../../components/glass';
import { AssetField } from '../fields/AssetField';
import { ControlWidget, type ControlContext } from '../Inspector';
import { useEditorShell } from '../shell';
import { countAsSlider, heldValues, withValue } from './control-inputs';
import { InstanceCountRow } from './InstanceCountRow';
import { SettingFrame, sliderState, type SettingRowProps, type SliderState } from './SettingFrame';
import { useDraft } from './use-draft';

/** One of the game's declared settings. */
export function SettingRow(props: SettingRowProps) {
  const { control, targets } = props.context;
  const { widget } = control;
  const counts = widget.kind === 'count' && widget.semantics === 'instances' && targets !== 'global';
  return counts ? <InstanceCountRow {...props} /> : <ValueRow {...props} />;
}

function ValueRow({ context, disabled, hasButton, ...frame }: SettingRowProps) {
  const { editor } = useEditorShell();
  const { doc } = editor.session;
  const { control, targets } = context;
  const { kind } = control.widget;
  const set = (value: unknown): EditorCommand => ({ op: 'set', control: control.id, targets, value });
  const { draft, move, pick, row } = useDraft({
    isSaved: (value) => heldValues(context, doc).every((held) => Object.is(held, value)),
    isShown: (value) => Object.is(context.value, value),
    save: (value) => editor.onCommand(set(value)),
    preview: (value) => withValue(context, doc, value),
    restMs: kind === 'text' || kind === 'color' ? 1_000 : undefined,
  });
  const shown = frame.compared ?? draft;
  const input = (slider: SliderState) => (
    <ValueInput
      context={shown ? { ...context, value: shown.value } : context}
      slider={slider}
      disabled={disabled || frame.compared !== undefined}
      move={move}
      pick={(value) => (value === undefined ? frame.onReset?.() : pick(value))}
    />
  );
  const { changed } = frame;
  return (
    <SettingFrame context={context} {...frame} {...row}>
      {kind === 'slider' || kind === 'count'
        ? (reset) => input(sliderState(changed, reset, hasButton))
        : input({ changed })}
    </SettingFrame>
  );
}

function ValueInput({
  context,
  slider,
  disabled,
  move,
  pick,
}: {
  context: ControlContext;
  slider: SliderState;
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
    const options = widget.palette.map((color) => ({ value: color, label: `${label}: ${color}`, color }));
    const picked = typeof value === 'string' ? value : undefined;
    return <GlassDevSwatches label={label} value={picked} options={options} onValueChange={pick} disabled={disabled} />;
  }
  const change = widget.kind === 'toggle' || widget.kind === 'choice' ? pick : move;
  return (
    <ControlWidget
      context={countAsSlider(context)}
      sliderState={slider}
      disabled={disabled}
      onCommand={(command) => command.op === 'set' && change(command.value)}
    />
  );
}
