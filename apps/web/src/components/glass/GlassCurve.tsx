import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { GlassSlider } from './GlassForms';
import './glass-curve.css';

/** A finger that only taps may move this far. */
const TAP = 5;
/** The room around the points: at the sides, above, and below with the numbers. */
const [SIDE, TOP, BOTTOM] = [10, 16, 24];

type CurveProps = {
  /** What the values are, such as "Speed". */
  label: string;
  /** What one of them belongs to, such as "Level". */
  axis?: string;
  /** The number of the first one. */
  first?: number;
  values: readonly number[];
  /** Another curve to compare with, drawn as a dashed line. */
  normal?: readonly number[];
  min: number;
  max: number;
  step?: number;
  unit?: string;
  /** The picked value, from 0. */
  at: number;
  disabled?: boolean;
  /** A tap picks. It changes nothing. */
  onPick(at: number): void;
  /** What the picked value should be. The caller decides about the others. */
  onMove(next: number): void;
};

/** The name of one value, such as "Level 3". */
export const curvePoint = (axis: string | undefined, number: number) =>
  [axis, number].filter((part) => part !== undefined).join(' ');

/** Numbers in a row as a line to drag, with a slider for the picked one (prototypes/ui/editor-values). */
export function GlassCurve(props: CurveProps) {
  const { label, axis, first = 1, values, min, max, step, unit = '', at, disabled, onPick, onMove } = props;
  const row = useRef<HTMLDivElement>(null);
  const name = curvePoint(axis, first + at);
  const pick = (next: number) => {
    onPick(next);
    /* The button is off at the end, and a controller would lose its place. */
    if (next === 0 || next === values.length - 1) row.current?.querySelector('input')?.focus();
  };
  return (
    <div className="ogm-curve">
      <Plot {...props} />
      <div className="ogm-curve-exact" ref={row} onKeyDown={walk}>
        <Step
          label={`${axis ?? 'Value'} before`}
          path="M15 18l-6-6 6-6"
          disabled={at === 0}
          onClick={() => pick(at - 1)}
        />
        <GlassSlider
          aria-label={`${label}, ${name}`}
          aria-valuetext={unit ? `${values[at]}${unit}` : undefined}
          {...{ min, max, step, disabled }}
          value={values[at]!}
          changed={false}
          onChange={({ currentTarget }) => onMove(currentTarget.valueAsNumber)}
        />
        <Step
          label={`Next ${axis ?? 'value'}`}
          path="M9 18l6-6-6-6"
          disabled={at >= values.length - 1}
          onClick={() => pick(at + 1)}
        />
      </div>
    </div>
  );
}

/**
 * Left and Right step the slider, so a controller comes to the buttons beside it with Up and Down, and from them on to
 * the rows around.
 */
function walk(event: KeyboardEvent<HTMLElement>) {
  const { key, target, currentTarget } = event;
  const input = currentTarget.querySelector('input')!;
  const [before, after] = currentTarget.querySelectorAll('button');
  const isOnSlider = target === input;
  const next =
    isOnSlider && key === 'ArrowUp'
      ? before
      : isOnSlider && key === 'ArrowDown'
        ? after
        : (target === before && (key === 'ArrowRight' || key === 'ArrowDown')) ||
            (target === after && (key === 'ArrowLeft' || key === 'ArrowUp'))
          ? input
          : undefined;
  if (!next || next.disabled) return;
  event.preventDefault();
  event.stopPropagation();
  next.focus();
}

function Step({ label, path, ...props }: { label: string; path: string; disabled: boolean; onClick(): void }) {
  return (
    <button type="button" aria-label={label} {...props}>
      <svg
        viewBox="0 0 24 24"
        width="20"
        height="20"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d={path} />
      </svg>
    </button>
  );
}

/** Drawn at its own size, so its points stay round. */
function useSize() {
  const plot = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 320, height: 132 });
  useLayoutEffect(() => {
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = plot.current!;
      if (width && height) setSize({ width, height });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(plot.current!);
    return () => observer.disconnect();
  }, []);
  return { plot, ...size };
}

function Plot({ values, normal, min, max, step = 1, first = 1, at, disabled, onPick, onMove }: CurveProps) {
  const { plot, width, height } = useSize();
  const column = (width - 2 * SIDE) / values.length;
  const rise = height - TOP - BOTTOM;
  const x = (index: number) => SIDE + column * (index + 0.5);
  const y = (value: number) => height - BOTTOM - ((value - min) / (max - min)) * rise;
  const line = (points: readonly number[]) =>
    points.map((value, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)} ${y(value).toFixed(1)}`).join('');

  /** What the finger holds. The value moves as far as the finger does, so a touch beside it does not make it jump. */
  const held = useRef<{ pointer: number; at: number; y: number; from: number; isDrag: boolean }>(undefined);
  const onPointerDown = ({ button, clientX, clientY, currentTarget, pointerId }: PointerEvent<SVGSVGElement>) => {
    if (button || held.current) return;
    const left = clientX - currentTarget.getBoundingClientRect().left - SIDE;
    const picked = Math.max(0, Math.min(values.length - 1, Math.floor(left / column)));
    currentTarget.setPointerCapture?.(pointerId);
    held.current = { pointer: pointerId, at: picked, y: clientY, from: values[picked]!, isDrag: false };
    onPick(picked);
  };
  const onPointerMove = ({ clientY, pointerId }: PointerEvent) => {
    const hold = held.current;
    /* Another finger may have gone on to the next point. */
    if (!hold || hold.pointer !== pointerId || hold.at !== at || disabled) return;
    const up = hold.y - clientY;
    hold.isDrag ||= Math.abs(up) > TAP;
    if (!hold.isDrag) return;
    const steps = Math.round((hold.from - min + (up / rise) * (max - min)) / step);
    const most = Math.floor((max - min) / step + 1e-9);
    onMove(Number((min + Math.max(0, Math.min(most, steps)) * step).toFixed(9)));
  };
  const letGo = ({ pointerId }: PointerEvent) => {
    if (held.current?.pointer === pointerId) held.current = undefined;
  };
  return (
    <svg
      ref={plot}
      className="ogm-curve-plot"
      data-changed={normal !== undefined || undefined}
      aria-hidden="true"
      {...{ onPointerDown, onPointerMove }}
      /* The slider keeps the focus: losing it would end the drag. */
      onMouseDown={(event) => event.preventDefault()}
      onPointerUp={letGo}
      onPointerCancel={letGo}
    >
      <rect className="ogm-curve-picked" x={x(at) - column / 2} y="0" width={column} height={height} rx="6" />
      {normal ? <path className="ogm-curve-normal" d={line(normal)} /> : null}
      <path className="ogm-curve-line" d={line(values)} />
      {values.map((value, index) => (index === at ? null : <circle key={index} cx={x(index)} cy={y(value)} r="4.5" />))}
      <circle className="ogm-curve-knob" cx={x(at)} cy={y(values[at]!)} r="10" />
      {[...new Set([0, values.length - 1])].map((index) => (
        <text key={index} x={x(index)} y={height - 7}>
          {first + index}
        </text>
      ))}
    </svg>
  );
}
