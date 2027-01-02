import {
  useRef,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { useFocusable } from '../../lib/input/focus';
import { GlassOrb } from './Glass';
import { activateGlassOnEnter } from './activation';
import { GlassSliderSuggested } from './GlassSliderSuggested';
import './glass.css';
import './glass-select-scope.css';
import './glass-review.css';
import './glass-slider.css';
import './glass-segmented-dots.css';
import './glass-suggested.css';
import './glass-segmented-touch.css';
import './glass-segmented-tone.css';
import './glass-board-editor.css';

/** `suggested`: the chat would choose this one. */
type Segment = { value: string; label: ReactNode; ariaLabel?: string; disabled?: boolean; suggested?: boolean };
export function GlassSegmented({
  label,
  value,
  options,
  onValueChange,
  disabled = false,
  tone,
  block,
  rim = 'line',
  appearance = 'default',
  spatialFocus,
  variant,
  material,
  className,
}: {
  label: string;
  value: string;
  options: readonly Segment[];
  onValueChange(value: string): void;
  disabled?: boolean;
  tone?: 'info';
  block?: boolean;
  rim?: 'line' | 'glass';
  appearance?: 'default' | 'glossy' | 'icons' | 'touch-icons' | 'dots';
  spatialFocus?: 'enabled' | 'initial';
  variant?: 'flat' | 'catalogue';
  /** The UX canvas's plain `.seg`: a 1 px edge in place of the glass rim. Dark theme only. */
  material?: 'canvas';
  className?: string;
}) {
  const initialOption = spatialFocus === 'initial' ? options.find((option) => !option.disabled) : undefined;
  return (
    <div
      className={[
        'ogm-glass-segmented',
        appearance === 'touch-icons' ? 'ogm-segment-icons ogm-segment-touch' : `ogm-segment-${appearance}`,
        block && 'ogm-block',
        variant === 'flat' && 'ogm-segment-flat',
        rim === 'glass' && 'ogm-segment-glass-rim',
        material === 'canvas' && 'ogm-segment-canvas',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      data-tone={tone}
      data-variant={variant}
      role="group"
      aria-label={label}
    >
      {options.map((option) => {
        const props: ButtonHTMLAttributes<HTMLButtonElement> = {
          type: 'button',
          disabled: disabled || option.disabled,
          'aria-label': option.ariaLabel,
          'aria-pressed': option.value === value,
          ...(option.suggested && { 'aria-description': 'Suggested', 'data-suggested': true }),
          onClick: () => onValueChange(option.value),
          onKeyDown: activateGlassOnEnter,
          children: option.label,
        };
        return spatialFocus ? (
          <SpatialSegment key={option.value} {...props} initial={option === initialOption} />
        ) : (
          <button key={option.value} {...props} />
        );
      })}
    </div>
  );
}

function SpatialSegment({ initial, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { initial: boolean }) {
  const { ref, focusSelf } = useFocusable({ focusable: !props.disabled, forceFocus: initial });
  return <button {...props} ref={ref} onFocus={() => focusSelf()} />;
}

type SliderProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'min' | 'max'> & {
  value: number;
  min?: number;
  max?: number;
  displayValue?: ReactNode;
  changed?: boolean;
  reset?: { label: string; onReset(): void; disabled?: boolean };
  /** Where the value came from, while something else moves it. */
  was?: number;
  /** What the chat would set it to, before anybody took it. */
  suggested?: { value: number; label: string };
  /** The UX canvas's plain slider: a 6 px track and a flat 24 px knob, 8 and 26 px in Settings. Dark theme only. */
  material?: 'canvas';
};
export function GlassSlider({
  value,
  min = 0,
  max = 100,
  className,
  style,
  displayValue,
  changed,
  reset,
  was,
  suggested,
  material,
  ...props
}: SliderProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const low = Number.isFinite(min) ? min : 0;
  const high = Number.isFinite(max) && max > low ? max : low + 1;
  const bounded = Number.isFinite(value) ? Math.max(low, Math.min(high, value)) : low;
  const requestedStep = Number(props.step);
  const step = Number.isFinite(requestedStep) && requestedStep > 0 ? requestedStep : 1;
  const stepsToMax = (high - low) / step;
  const maxSteps = Math.floor(stepsToMax + Number.EPSILON * Math.max(1, Math.abs(stepsToMax)) * 4);
  const current =
    props.step === 'any'
      ? bounded
      : Number((low + Math.min(Math.round((bounded - low) / step), maxSteps) * step).toPrecision(15));
  const fill = `${((current - low) / (high - low)) * 100}%`;
  const input = (
    <input
      {...props}
      ref={inputRef}
      type="range"
      min={low}
      max={high}
      value={current}
      className={['ogm-glass-slider', material === 'canvas' && 'ogm-slider-canvas', className]
        .filter(Boolean)
        .join(' ')}
      data-changed={changed || undefined}
      style={{ ...style, '--ogm-slider-fill': fill } as CSSProperties}
    />
  );
  if (displayValue == null && changed === undefined && !reset) return input;
  const back = changed &&
    reset && {
      ...{ label: reset.label, disabled: props.disabled || props.readOnly || reset.disabled },
      onReset() {
        reset.onReset();
        inputRef.current?.focus();
      },
    };
  return (
    <span
      className="ogm-slider-field"
      data-changed={changed || undefined}
      style={{ '--ogm-slider-fill': fill } as CSSProperties}
    >
      {input}
      {displayValue == null ? null : <output>{displayValue}</output>}
      {back ? <GlassControlReset {...back} /> : null}
      {was === undefined ? null : (
        <i
          className="ogm-slider-was"
          aria-hidden="true"
          style={{ '--ogm-slider-from': (was - low) / (high - low) } as CSSProperties}
        />
      )}
      {suggested ? (
        <GlassSliderSuggested slider={inputRef} at={(suggested.value - low) / (high - low)} label={suggested.label} />
      ) : null}
    </span>
  );
}

/** A slider with two ends. An end moved past the other takes it along, so the range never turns around. */
export function GlassRange({
  label,
  value: [low, high],
  min,
  max,
  step,
  displayValue,
  disabled,
  onValueChange,
}: {
  label: string;
  value: readonly [low: number, high: number];
  min: number;
  max: number;
  step?: number;
  displayValue?: ReactNode;
  disabled?: boolean;
  onValueChange(value: [low: number, high: number]): void;
}) {
  const at = (end: number) => `${((Math.max(min, Math.min(max, end)) - min) / (max - min || 1)) * 100}%`;
  const track = { min, max, step, disabled };
  return (
    <span className="ogm-slider-field">
      <span
        className="ogm-glass-range"
        role="group"
        aria-label={label}
        style={{ '--ogm-range-low': at(low), '--ogm-range-high': at(high) } as CSSProperties}
      >
        <GlassSlider
          {...track}
          aria-label={`${label} from`}
          value={low}
          /* Where the ends meet near the top, the lower one is the one with room to move. */
          style={low > (min + max) / 2 ? { zIndex: 1 } : undefined}
          onChange={({ currentTarget: { valueAsNumber: next } }) => onValueChange([next, Math.max(next, high)])}
        />
        <GlassSlider
          {...track}
          aria-label={`${label} to`}
          value={high}
          onChange={({ currentTarget: { valueAsNumber: next } }) => onValueChange([Math.min(low, next), next])}
        />
      </span>
      {displayValue == null ? null : <output>{displayValue}</output>}
    </span>
  );
}

export function GlassControlReset({
  label,
  onReset,
  disabled,
}: NonNullable<SliderProps['reset']> & { disabled?: boolean }) {
  return (
    <GlassOrb size="sm" className="ogm-glass-reset" aria-label={label} onClick={onReset} disabled={disabled}>
      <svg
        viewBox="0 0 24 24"
        width="16"
        height="16"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3" />
      </svg>
    </GlassOrb>
  );
}

export function GlassField({
  id,
  label,
  error,
  children,
}: {
  id: string;
  label: ReactNode;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="ogm-glass-field">
      <label htmlFor={id}>{label}</label>
      {children}
      {error && (
        <span id={`${id}-error`} className="ogm-glass-field-error" role="alert">
          <svg
            viewBox="0 0 24 24"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7.5v5.5M12 16.5h.01" />
          </svg>
          {error}
        </span>
      )}
    </div>
  );
}

type SelectProps = SelectHTMLAttributes<HTMLSelectElement> &
  (
    | { appearance: 'scope'; image?: string | null; avatar?: never }
    /** In a row of a table: no box, only the value and its arrow. */
    | { appearance: 'row'; image?: never; avatar?: never }
    | { appearance?: never; image?: never; avatar?: { initial: string; tone: 'go' | 'info' | 'live' } }
  );

export function GlassSelect({ avatar, className, children, appearance, image, ...props }: SelectProps) {
  return (
    <span
      className={['ogm-glass-select', avatar && 'ogm-select-with-avatar', className].filter(Boolean).join(' ')}
      data-appearance={appearance}
    >
      {appearance === 'scope' && image && <img className="ogm-glass-select-image" src={image} alt="" />}
      {avatar && (
        <span className={`ogm-glass-select-avatar ogm-tone-${avatar.tone}`} aria-hidden="true">
          {avatar.initial}
        </span>
      )}
      <select {...props}>{children}</select>
      {(avatar || appearance === 'row') && (
        <svg
          className="ogm-glass-select-arrow"
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth={appearance === 'row' ? 2 : 2.2}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      )}
    </span>
  );
}

type CheckboxProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { label: ReactNode };
export function GlassCheckbox({ label, className, ...props }: CheckboxProps) {
  return (
    <label className={['ogm-glass-checkbox', className].filter(Boolean).join(' ')}>
      <input {...props} type="checkbox" />
      <span>{label}</span>
    </label>
  );
}

type NoteFieldProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'children' | 'aria-label'> & {
  label: string;
  /** Show the label above the text; otherwise it is the textarea's accessible name only. */
  labelVisible?: boolean;
  presentation?: 'review';
  /** Controls beside the text inside the same box, such as a Re-review checkbox or a dictate button. */
  children?: ReactNode;
};
/** A note textarea and its companion controls in one rounded glass box. */
export function GlassNoteField({
  label,
  labelVisible = false,
  presentation,
  children,
  className,
  ...props
}: NoteFieldProps) {
  const input = <textarea {...props} className="ogm-note-input" aria-label={labelVisible ? undefined : label} />;
  return (
    <div
      className={['ogm-glass-note-field', presentation === 'review' && 'ogm-note-review', className]
        .filter(Boolean)
        .join(' ')}
    >
      {labelVisible ? (
        <label className="ogm-note-text">
          <span className="ogm-note-label">{label}</span>
          {input}
        </label>
      ) : (
        input
      )}
      {children}
    </div>
  );
}
