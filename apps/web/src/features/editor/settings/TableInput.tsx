import { useState } from 'react';

import type { ControlDecl } from '@ogm/contracts/browser';
import { isLastShare, setCell, shares } from '@ogm/design-log/browser';

import { GlassColumns, GlassSelect, GlassSlider } from '../../../components/glass';
import { ControlWidget } from '../fields/ControlWidget';
import { isSame } from './control-inputs';
import { goAcross } from './keys';
import { useLinkedDraft } from './linked-draft';
import { SettingFrame, type SettingRowProps } from './SettingFrame';

type TableWidget = Extract<ControlDecl['widget'], { kind: 'table' }>;
type Column = TableWidget['columns'][number];
type Row = Readonly<Record<string, unknown>>;

type TableProps = {
  /** What the rows are, such as "Enemies". */
  label: string;
  /** The key in each row that names it. */
  rowLabel: string;
  columns: readonly Column[];
  rows: readonly Row[];
  /** The rows before they were changed. */
  normal?: readonly Row[];
  /** The key of the column to show. */
  column: string;
  disabled?: boolean;
  onColumn(key: string): void;
  /** A step on the way to a value. The last one above 0 in a column of shares never gets there. */
  onMove(row: number, value: unknown): void;
  /** A whole value. */
  onPick(row: number, value: unknown): void;
};

/** Rows with several values each: one column at a time, with an input for every row (prototypes/ui/editor-values). */
export function TableInput({ label, rowLabel, columns, rows, normal, column, onColumn, ...cells }: TableProps) {
  const open = columns.find(({ key }) => key === column) ?? columns[0]!;
  const parts = open.share && shares(rows, open.key);
  return (
    <>
      {columns.length > 1 && (
        <GlassColumns
          label={label}
          value={open.key}
          options={columns.map(({ key, label }) => ({ value: key, label }))}
          onValueChange={onColumn}
          onKeyDown={goAcross}
        />
      )}
      <div className="ogm-table-rows">
        {rows.map((row, at) => (
          <div
            className="ogm-table-row"
            key={at}
            data-changed={(normal && !isSame(row[open.key], normal[at]?.[open.key])) || undefined}
          >
            <span className="ogm-table-name">{String(row[rowLabel])}</span>
            <Cell
              {...cells}
              {...{ rows, at }}
              column={open}
              name={columns.length > 1 ? `${String(row[rowLabel])}, ${open.label}` : String(row[rowLabel])}
              part={parts ? `${parts[at]}%` : undefined}
            />
          </div>
        ))}
      </div>
    </>
  );
}

function Cell({
  column: { key, widget, share },
  rows,
  at,
  name,
  part,
  disabled,
  onMove,
  onPick,
}: Pick<TableProps, 'rows' | 'disabled' | 'onMove' | 'onPick'> & {
  column: Column;
  at: number;
  name: string;
  part?: string;
}) {
  const value = rows[at]![key];
  if (widget.kind === 'slider') {
    const { min, max, step = 1, unit = '' } = widget;
    const text = part ?? `${Number(value)}${unit}`;
    return (
      <>
        <GlassSlider
          aria-label={name}
          aria-valuetext={part || unit ? text : undefined}
          {...{ min, max, step, disabled }}
          changed={false}
          value={Number(value)}
          onChange={({ currentTarget: { valueAsNumber: next } }) =>
            onMove(at, share && next === 0 && isLastShare(rows, at, key) ? step : next)
          }
        />
        <output>{text}</output>
      </>
    );
  }
  if (widget.kind === 'choice')
    return (
      <GlassSelect
        appearance="row"
        aria-label={name}
        value={String(value)}
        disabled={disabled}
        onChange={(event) => onPick(at, event.currentTarget.value)}
      >
        {widget.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </GlassSelect>
    );
  const control = { id: key, label: name, widget, default: value } as unknown as ControlDecl;
  return (
    <ControlWidget
      context={{ control, targets: 'global', value } as Parameters<typeof ControlWidget>[0]['context']}
      disabled={disabled}
      onCommand={(command) => command.op === 'set' && (widget.kind === 'toggle' ? onPick : onMove)(at, command.value)}
    />
  );
}

/** A setting that is a list of rows. What no column shows stays as it is. */
export function TableSetting({ context, disabled, shipped, ...frame }: SettingRowProps) {
  const { control } = context;
  const { columns, rowLabel } = control.widget as TableWidget;
  const [column, setColumn] = useState(columns[0]!.key);
  const isText = columns.find(({ key }) => key === column)?.widget.kind === 'text';
  const { draft, move, pick, settle, row } = useLinkedDraft(context, isText ? 1_000 : undefined);
  /* Steps add up: two rows may be moved before the first is saved. */
  const mine = (draft?.value ?? context.value) as Row[];
  return (
    <SettingFrame context={context} {...frame} wide={{}} {...row}>
      <TableInput
        label={control.label}
        {...{ rowLabel, columns, column }}
        rows={(frame.compared?.value as Row[] | undefined) ?? mine}
        normal={shipped as Row[] | undefined}
        disabled={disabled || frame.compared !== undefined}
        onColumn={(next) => {
          settle();
          setColumn(next);
        }}
        onMove={(at, value) => move(setCell(mine, at, column, value))}
        onPick={(at, value) => pick(setCell(mine, at, column, value))}
      />
    </SettingFrame>
  );
}
