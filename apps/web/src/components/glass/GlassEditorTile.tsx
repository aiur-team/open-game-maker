import type { ComponentProps } from 'react';
import { GlassButton } from './Glass';
import './glass-editor-tile.css';

type Props = Omit<ComponentProps<typeof GlassButton>, 'children' | 'tone' | 'size' | 'shape'> & {
  label: string;
  thumbnail?: string;
  count?: number;
  variant?: 'class';
};

/** Compact, optionally illustrated pick for an editor palette. */
export function GlassEditorTile({ label, thumbnail, count, variant, className, ...props }: Props) {
  const placed = count !== undefined && count > 0 ? count : undefined;
  return (
    <GlassButton
      {...props}
      className={['ogm-editor-tile', variant && `ogm-editor-tile-${variant}`, className].filter(Boolean).join(' ')}
      tone={variant === 'class' ? 'ghost' : undefined}
      shape="card"
      size="sm"
      aria-label={props['aria-label'] ?? (placed === undefined ? label : `${label}, ${placed} placed`)}
    >
      {thumbnail && <img src={thumbnail} alt="" />}
      <span className="ogm-editor-tile-label">{label}</span>
      {placed !== undefined && (
        <span className="ogm-editor-tile-count" aria-hidden="true">
          {placed}
        </span>
      )}
    </GlassButton>
  );
}
