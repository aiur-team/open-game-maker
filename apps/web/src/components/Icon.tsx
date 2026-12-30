import { ICONS } from '../icons';

// The SVG comes only from the constant ICONS table, never from user input.
export function Icon({
  name,
  className,
  size,
  uncentred,
}: {
  name: string;
  className?: string;
  size?: number;
  /** The drawing where its own grid has it, for an icon beside a word; the icon set's shift is for circle buttons. */
  uncentred?: boolean;
}) {
  const svg = Object.hasOwn(ICONS, name) ? ICONS[name]! : '';
  return (
    <span
      className={className ? `icon ${className}` : 'icon'}
      style={size === undefined ? undefined : { width: size, height: size }}
      dangerouslySetInnerHTML={{ __html: uncentred ? svg.replace(/viewBox="[^"]*"/, 'viewBox="0 0 256 256"') : svg }}
    />
  );
}
