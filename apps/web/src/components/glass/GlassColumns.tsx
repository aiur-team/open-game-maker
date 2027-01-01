import type { KeyboardEvent } from 'react';

import { GlassSegmented } from './GlassForms';
import './glass-table.css';

/** Which column of a table to show: one bar for up to four, chips on as many lines as it takes for more. */
export function GlassColumns({
  label,
  value,
  options,
  onValueChange,
  onKeyDown,
}: {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onValueChange(value: string): void;
  onKeyDown?(event: KeyboardEvent<HTMLElement>): void;
}) {
  if (options.length <= 4)
    return <GlassSegmented className="ogm-table-columns" {...{ label, value, options, onValueChange }} />;
  return (
    <div className="ogm-table-chips" role="group" aria-label={label} onKeyDown={onKeyDown}>
      {options.map((option) => (
        <button
          type="button"
          key={option.value}
          aria-pressed={option.value === value}
          onClick={() => onValueChange(option.value)}
        >
          <span>{option.label}</span>
        </button>
      ))}
    </div>
  );
}
