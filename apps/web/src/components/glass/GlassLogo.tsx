import type { HTMLAttributes } from 'react';

import { apiMediaProps } from '../../lib/api/origin';
import { Icon } from '../Icon';
import { CatalogueIcon } from './CatalogueIcon';
import { GlassButton, GlassOrb, GlassPane } from './Glass';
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
      {working && <ImageWorking />}
      {logo && (
        <GlassOrb
          size="sm"
          className="ogm-background-eye"
          aria-label={logoHidden ? 'Show logo' : 'Hide logo'}
          onClick={onToggleLogo}
        >
          <CatalogueIcon name={logoHidden ? 'eyeOff' : 'eye'} size={20} />
        </GlassOrb>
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
  kind = 'logo',
}: {
  logo: string;
  label: string;
  selected: boolean;
  onSelect(): void;
  /** A background is opaque: its thumbnail shows it edge to edge at its own shape, without the checkerboard. */
  kind?: 'logo' | 'background';
}) {
  const className = kind === 'background' ? 'ogm-logo-option ogm-logo-option-background' : 'ogm-logo-option';
  return (
    <GlassButton className={className} shape="card" aria-label={label} aria-pressed={selected} onClick={onSelect}>
      <img className="ogm-logo-artwork lgo" {...apiMediaProps(logo)} alt="" />
    </GlassButton>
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

/**
 * On a game's picture after a rename: one button for a logo with the new name, then the old and the new one to take
 * (small-states boards logo-offer, logo-pick and logo-cog).
 */
export function GlassLogoOffer({
  old,
  renamed,
  background,
  working,
  taken,
  onMake,
  onTake,
}: {
  old: string;
  renamed?: string;
  background?: string;
  working: boolean;
  taken: boolean;
  onMake(): void;
  onTake(taken: boolean): void;
}) {
  return (
    <>
      <span className="sr" role="status">
        {renamed ? 'The new logo is ready' : working ? 'Making the logo' : ''}
      </span>
      {!renamed ? (
        <>
          {working && <ImageWorking />}
          <GlassButton
            className="ogm-logo-offer"
            tone="glassy"
            size="sm"
            aria-busy={working}
            aria-disabled={working || undefined}
            onClick={onMake}
          >
            <Icon name="sparkle" size={18} />
            New logo
          </GlassButton>
        </>
      ) : (
        <div className="ogm-logo-pair" role="group" aria-label="Logo">
          {[old, renamed].map((logo, index) => (
            <GlassButton
              key={index}
              shape="card"
              aria-label={index ? 'New logo' : 'Old logo'}
              aria-pressed={taken === (index === 1)}
              onClick={() => onTake(index === 1)}
            >
              {background && <img className="ogm-logo-pair-background" {...apiMediaProps(background)} alt="" />}
              <img {...apiMediaProps(logo)} alt="" />
            </GlassButton>
          ))}
        </div>
      )}
    </>
  );
}
