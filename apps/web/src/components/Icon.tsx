import { ICONS } from '../icons';

// The SVG comes only from the constant ICONS table, never from user input.
export function Icon({ name, className, size }: { name: string; className?: string; size?: number }) {
  return (
    <span
      className={className ? `icon ${className}` : 'icon'}
      style={size === undefined ? undefined : { width: size, height: size }}
      dangerouslySetInnerHTML={{ __html: ICONS[name] ?? '' }}
    />
  );
}
