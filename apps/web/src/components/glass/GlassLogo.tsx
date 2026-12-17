import type { HTMLAttributes } from 'react';

import { apiMediaProps } from '../../lib/api/origin';
import { CatalogueIcon } from './CatalogueIcon';
import { GlassButton, GlassPane } from './Glass';
import './logo.css';

export function GlassLogoPreview({
  logo,
  title,
  className,
  ...props
}: HTMLAttributes<HTMLDivElement> & { logo?: string; title: string }) {
  return (
    <GlassPane {...props} className={['ogm-logo-preview', className].filter(Boolean).join(' ')}>
      {logo && <img className="ogm-logo-artwork lgo" {...apiMediaProps(logo)} alt={`${title} logo`} />}
      {logo && <AiGenerated />}
    </GlassPane>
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

export function GlassLogoFontChip({ preference, font }: { preference: 'like' | 'dislike'; font: string }) {
  return (
    <span className="ogm-logo-font-chip fchip">
      <span role="img" aria-label={preference === 'like' ? 'Like' : 'Dislike'}>
        <CatalogueIcon name={preference === 'like' ? 'logoLike' : 'logoDislike'} size={15} />
      </span>
      {font}
    </span>
  );
}
