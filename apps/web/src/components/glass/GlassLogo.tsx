import type { HTMLAttributes } from 'react';

import { apiMediaProps } from '../../lib/api/origin';
import { CatalogueIcon } from './CatalogueIcon';
import { GlassButton, GlassPane } from './Glass';
import './logo.css';

type PreviewProps = HTMLAttributes<HTMLDivElement> & { title: string; logo?: string; working?: boolean };

/** The current image. Before the first one it is an empty card with the game's title as text (Kevin, 2026-12-20). */
export function GlassLogoPreview({ logo, title, working, className, ...props }: PreviewProps) {
  return (
    <GlassPane
      {...props}
      className={['ogm-logo-preview', className].filter(Boolean).join(' ')}
      aria-busy={working || undefined}
    >
      {logo ? (
        <img className="ogm-logo-artwork lgo" {...apiMediaProps(logo)} alt={`${title} logo`} />
      ) : (
        <span className="ogm-logo-title">{title}</span>
      )}
      {logo && <AiGenerated />}
      {working && <ImageWorking />}
    </GlassPane>
  );
}

/**
 * A background under the current logo, which sits on top as its own layer where the background keeps its calm middle.
 * The eye shows or hides the logo (Kevin, 2026-12-20: a small translucent eye, its words only for screen readers).
 */
export function GlassBackgroundPreview({
  background,
  logo,
  title,
  working,
  logoHidden,
  onToggleLogo,
  className,
  ...props
}: PreviewProps & { background?: string; logoHidden: boolean; onToggleLogo(): void }) {
  return (
    <GlassPane
      {...props}
      className={['ogm-logo-preview ogm-background-preview', className].filter(Boolean).join(' ')}
      aria-busy={working || undefined}
    >
      {background && (
        <img className="ogm-background-artwork" {...apiMediaProps(background)} alt={`${title} background`} />
      )}
      {logo && !logoHidden && (
        <img className="ogm-logo-artwork ogm-background-logo" {...apiMediaProps(logo)} alt={`${title} logo`} />
      )}
      {!background && !logo && <span className="ogm-logo-title">{title}</span>}
      {background && <AiGenerated />}
      {working && <ImageWorking />}
      {logo && (
        <button
          type="button"
          className="ogm-background-eye"
          aria-label={logoHidden ? 'Show logo' : 'Hide logo'}
          onClick={onToggleLogo}
        >
          <span>
            <CatalogueIcon name={logoHidden ? 'eyeOff' : 'eye'} size={18} />
          </span>
        </button>
      )}
    </GlassPane>
  );
}

/** The image area's own progress animation while a new image renders. */
function ImageWorking() {
  return (
    <span className="ogm-image-working" aria-hidden="true">
      <CatalogueIcon name="ai" size={32} />
    </span>
  );
}

export function GlassLogoOption({
  logo,
  label,
  selected,
  onSelect,
}: {
  logo: string;
  label: string;
  selected: boolean;
  onSelect(): void;
}) {
  return (
    <GlassButton className="ogm-logo-option" shape="card" aria-label={label} aria-pressed={selected} onClick={onSelect}>
      <img className="ogm-logo-artwork lgo" {...apiMediaProps(logo)} alt="" />
      <AiGenerated />
    </GlassButton>
  );
}

/** Every logo here comes from image generation; NgLogo marks each one with this badge. */
function AiGenerated() {
  return (
    <span className="ogm-logo-ai" role="img" aria-label="AI-generated">
      <CatalogueIcon name="ai" size={14} />
    </span>
  );
}

/** A logo option still generating: the option tile with a pulsing AI sparkle. */
export function GlassLogoLoading() {
  return (
    <span className="ogm-logo-loading" aria-hidden="true">
      <CatalogueIcon name="ai" size={28} />
    </span>
  );
}
