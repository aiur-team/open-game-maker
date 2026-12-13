import './selection-dots.css';

export function GlassSelectionDots({ count, max, className = '' }: { count: number; max: number; className?: string }) {
  return (
    <div className={`ogm-selection-dots ${className}`.trim()} role="img" aria-label={`${count} of ${max} picked`}>
      {Array.from({ length: max }, (_, index) => (
        <span className={index < count ? 'filled' : undefined} aria-hidden="true" key={index} />
      ))}
    </div>
  );
}
