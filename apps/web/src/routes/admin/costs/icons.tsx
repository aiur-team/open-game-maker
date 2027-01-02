/** A line icon of the AdminCosts board: its own path at its own size and weight. */
export function CostIcon({
  d,
  size,
  stroke = 2.2,
  className,
}: {
  d: string;
  size: number;
  stroke?: number;
  className?: string;
}) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}

/** The stop sign with its square, on every button that stops something. */
export const StopIcon = () => (
  <svg
    viewBox="0 0 24 24"
    width="18"
    height="18"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M8 3h8l5 5v8l-5 5H8l-5-5V8z" />
    <rect x="9" y="9" width="6" height="6" rx="1" fill="currentColor" stroke="none" />
  </svg>
);

export const PATHS = {
  next: 'M9 5l7 7-7 7',
  outside: 'M9 5h10v10M19 5L6 18',
  stopped: 'M7 7h10v10H7z',
  over: 'M8 3h8l5 5v8l-5 5H8l-5-5V8zM12 8v5M12 16h.01',
  near: 'M12 4L2.5 20h19zM12 10v4M12 17h.01',
  unread: 'M5 12h14',
  old: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7v5l3 2',
};
