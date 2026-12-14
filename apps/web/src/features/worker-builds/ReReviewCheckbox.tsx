import { useId, type ReactNode } from 'react';
import { GlassCheckbox, GlassField, GlassTextarea } from '../../components/glass';
import './re-review-checkbox.css';

export function ReReviewCheckbox({
  checked,
  onChange,
  disabled = false,
}: {
  checked: boolean;
  onChange(value: boolean): void;
  disabled?: boolean;
}) {
  return (
    <GlassCheckbox
      className="review-check"
      label="Re-review"
      disabled={disabled}
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
    />
  );
}

/** A review's optional note beside its Re-review checkbox, as one row. */
export function ReviewNoteField({
  label = 'Note (optional)',
  value,
  onChange,
  maxLength,
  disabled = false,
  readOnly,
  children,
}: {
  label?: string;
  value: string;
  onChange(value: string): void;
  maxLength: number;
  disabled?: boolean;
  readOnly?: boolean;
  /** The Re-review checkbox, when the note has one. */
  children?: ReactNode;
}) {
  const id = useId();
  const field = (
    <GlassField id={id} label={label}>
      <GlassTextarea
        id={id}
        value={value}
        readOnly={readOnly}
        disabled={disabled}
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
      />
    </GlassField>
  );
  return children ? (
    <div className="review-note-row">
      {field}
      {children}
    </div>
  ) : (
    field
  );
}
