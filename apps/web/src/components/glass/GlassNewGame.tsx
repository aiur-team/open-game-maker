import type { CSSProperties, Ref } from 'react';
import { Icon } from '../Icon';
import { AssetTile, LicenceBadge, UsedInBadge, type LicenceKind } from './Catalogue';
import { CatalogueIcon } from './CatalogueIcon';
import { GlassButton, GlassRow } from './Glass';
import { GlassOption } from './GlassMedia';
import './new-game.css';
import './summary-row.css';

type WantChoice = 'want' | 'avoid';
type Appearance = 'canvas' | 'new-game';

export function GlassWantButtons({
  label,
  value,
  onChange,
  variant = 'canvas',
  size = 'md',
}: {
  label: string;
  value?: WantChoice;
  onChange(value: WantChoice): void;
  variant?: 'canvas' | 'adjust' | 'sound';
  size?: 'sm' | 'md';
}) {
  const labels = variant === 'sound' ? ['Like', 'Dislike'] : ['Want', "Don't want"];
  return (
    <div className="ogm-want-buttons" data-variant={variant} data-size={size} role="group" aria-label={label}>
      {(['want', 'avoid'] as const).map((choice, index) => (
        <GlassButton
          key={choice}
          data-choice={choice}
          aria-label={`${labels[index]} ${label}`}
          aria-pressed={value === choice}
          onClick={() => onChange(choice)}
        >
          {variant === 'adjust' ? (
            <Icon name={choice === 'want' ? 'thumbsUp' : 'thumbsDown'} />
          ) : (
            <CatalogueIcon name={choice === 'want' ? 'like' : 'dislike'} size={18} />
          )}
        </GlassButton>
      ))}
    </div>
  );
}

type AdjustTileProps = {
  title: string;
  image?: string | null;
  kind?: string | null;
  usedInCount?: number;
  value?: WantChoice;
  openLabel?: string;
  onOpen(): void;
  onChange(value: WantChoice): void;
} & (
  | {
      variant?: undefined;
      pack?: string;
      licence?: LicenceKind;
      drillCount?: { count: number; unit: 'pack' | 'asset' };
      selected?: boolean;
    }
  | { variant: 'asset'; pack: string; licence: LicenceKind }
  | { variant: 'group'; licence?: LicenceKind }
);

export function GlassAdjustTile(props: AdjustTileProps) {
  const { title, image, kind, usedInCount, value, onOpen, onChange, variant, licence } = props;
  const useBadge = usedInCount === undefined ? null : <UsedInBadge count={usedInCount} />;
  return (
    <div
      className="ogm-adjust-tile"
      data-variant={variant ?? 'canvas'}
      data-choice={value}
      data-kind={kind ?? undefined}
      data-selected={props.variant === undefined && props.selected ? true : undefined}
    >
      {props.variant === 'asset' ? (
        <AssetTile
          title={title}
          pack={props.pack}
          image={image ?? undefined}
          kind={kind}
          licence={props.licence}
          usedInCount={usedInCount}
          onClick={onOpen}
        />
      ) : props.variant === 'group' ? (
        <div className="ogm-adjust-group-media">
          <GlassOption
            material="catalogue"
            accent="create"
            label={title}
            selected={false}
            icon={image ? <img src={image} alt="" /> : undefined}
            onClick={onOpen}
          />
          {licence && <LicenceBadge kind={licence} />}
          {useBadge}
        </div>
      ) : (
        <>
          <button
            type="button"
            className="catalogue-image"
            aria-label={props.openLabel ?? `${props.drillCount ? 'Open' : 'Preview'} ${title}`}
            onClick={onOpen}
          >
            {image ? <img src={image} alt="" /> : kind && <CatalogueIcon name={kind} size={40} />}
            {licence && <LicenceBadge kind={licence} />}
            {props.drillCount && (
              <span
                className="ogm-adjust-drill-count"
                aria-label={`${props.drillCount.count} ${props.drillCount.unit}${props.drillCount.count === 1 ? '' : 's'}`}
              >
                <CatalogueIcon name="layers" size={12} />
                {props.drillCount.count}
              </span>
            )}
            {useBadge}
          </button>
          <span className="catalogue-name">{title}</span>
          {props.pack && <span className="catalogue-pack">{props.pack}</span>}
        </>
      )}
      <GlassWantButtons label={title} value={value} onChange={onChange} variant={variant ? 'adjust' : 'canvas'} />
    </div>
  );
}

export function GlassAdjustPackRow({
  title,
  image,
  detail,
  usedInCount,
  value,
  onOpen,
  onChange,
}: {
  title: string;
  image?: string | null;
  detail?: string;
  usedInCount?: number;
  value?: WantChoice;
  onOpen(): void;
  onChange(value: WantChoice): void;
}) {
  return (
    <GlassRow className="ogm-adjust-pack-row" data-choice={value}>
      <GlassButton embedded tone="ghost" onClick={onOpen} aria-label={`Open ${title}`}>
        <span className="ogm-summary-thumb">{image && <img src={image} alt="" />}</span>
        <span className="ogm-summary-copy">
          <b>{title}</b>
          {detail && <small>{detail}</small>}
        </span>
      </GlassButton>
      {usedInCount !== undefined && <UsedInBadge count={usedInCount} />}
      <GlassWantButtons label={title} size="sm" value={value} onChange={onChange} />
    </GlassRow>
  );
}

export function GlassAssetCount({ label, icon, count }: { label: string; icon: string; count: number }) {
  return (
    <div className="ogm-asset-count" role="listitem" aria-label={`${label}: ${count}`}>
      <CatalogueIcon name={icon} size={18} />
      <b>{count}</b>
    </div>
  );
}

export function GlassDrillTally({
  wanted,
  unwanted,
  appearance = 'canvas',
}: {
  wanted: number;
  unwanted: number;
  appearance?: Appearance;
}) {
  return (
    <div
      className="ogm-drill-tally"
      data-appearance={appearance}
      role="status"
      aria-label={`${wanted} wanted, ${unwanted} not wanted`}
    >
      {appearance === 'new-game' ? (
        <>
          <Icon name="thumbsUp" />
          {wanted}
          <Icon name="thumbsDown" />
          {unwanted}
        </>
      ) : (
        <>
          <CatalogueIcon name="like" />
          <b>{wanted}</b>
          <CatalogueIcon name="dislike" />
          <b>{unwanted}</b>
        </>
      )}
    </div>
  );
}

export function GlassStepDots({
  step,
  total,
  appearance = 'canvas',
  tone,
}: {
  /** The current step, starting at 1. */
  step: number;
  total: number;
  appearance?: Appearance;
  tone?: 'create';
}) {
  return (
    <div
      className="new-dots dots"
      data-tone={tone}
      data-appearance={appearance}
      role="img"
      aria-label={`Step ${step} of ${total}`}
    >
      {Array.from({ length: total }, (_, index) => (
        <i key={index} data-state={index + 1 < step ? 'done' : index + 1 === step ? 'current' : undefined} />
      ))}
    </div>
  );
}

export function GlassPickCapacity({ count, capacity }: { count: number; capacity: number }) {
  return (
    <div className="ogm-pick-capacity">
      <span>Pick up to {capacity}</span>
      <div role="img" aria-label={`${count} of ${capacity} picked`}>
        {Array.from({ length: capacity }, (_, index) => (
          <i key={index} data-filled={index < count} />
        ))}
      </div>
    </div>
  );
}

export function GlassSummaryRow({
  title,
  detail,
  image,
  usedInCount,
  choice,
  onEdit,
  appearance = 'canvas',
}: {
  title: string;
  detail?: string;
  image?: string;
  usedInCount?: number;
  choice: WantChoice;
  onEdit(): void;
  appearance?: Appearance;
}) {
  return (
    <GlassButton className="ogm-summary-row" data-appearance={appearance} data-choice={choice} onClick={onEdit}>
      {image && (
        <span className="ogm-summary-thumb">
          <img src={image} alt="" />
        </span>
      )}
      <span className="ogm-summary-copy">
        <b>{title}</b>
        {detail && <small>{detail}</small>}
      </span>
      {usedInCount !== undefined && <UsedInBadge count={usedInCount} />}
      {appearance === 'new-game' ? (
        <Icon name={choice === 'want' ? 'thumbsUp' : 'thumbsDown'} />
      ) : (
        <CatalogueIcon name={choice === 'want' ? 'like' : 'dislike'} />
      )}
    </GlassButton>
  );
}

export function GlassFontPreview({
  title,
  subtitle,
  image,
  titleStyle,
  subtitleStyle,
  appearance = 'canvas',
}: {
  title: string;
  subtitle: string;
  image?: string | null;
  titleStyle?: CSSProperties;
  subtitleStyle?: CSSProperties;
  appearance?: Appearance;
}) {
  return (
    <div className="new-font-preview" data-appearance={appearance} role="img" aria-label={`${title}. ${subtitle}`}>
      {image && <img src={image} alt="" />}
      <span className="new-font-preview-shade" />
      <div className="new-font-preview-copy">
        <span className="new-font-preview-title" style={titleStyle}>
          {title}
        </span>
        <span className="new-font-preview-subtitle" style={subtitleStyle}>
          {subtitle}
        </span>
      </div>
    </div>
  );
}

export function GlassFontTile({
  ref,
  name,
  sample,
  detail,
  sampleStyle,
  licence,
  openFontLicense = false,
  selected = false,
  onSelect,
  onFocus,
  restriction,
  appearance = 'canvas',
  'aria-label': ariaLabel = name,
}: {
  ref?: Ref<HTMLDivElement>;
  name: string;
  sample: string;
  detail: string;
  sampleStyle?: CSSProperties;
  licence?: LicenceKind;
  openFontLicense?: boolean;
  selected?: boolean;
  onSelect(): void;
  onFocus?(): void;
  restriction?: string;
  appearance?: Appearance;
  'aria-label'?: string;
}) {
  const badges = (
    <>
      {licence && <LicenceBadge kind={licence} />}
      {openFontLicense && licence !== 'OFL' && <LicenceBadge kind="OFL" />}
    </>
  );
  return (
    <div ref={ref} className="new-font-tile" data-appearance={appearance} onFocus={onFocus}>
      {appearance === 'new-game' ? (
        <>
          <GlassOption
            accent="create"
            material="catalogue"
            label={name}
            icon={<span style={sampleStyle}>{sample}</span>}
            selected={selected}
            onClick={onSelect}
            aria-label={ariaLabel}
            aria-description={restriction}
            title={restriction}
          />
          {badges}
          <small>{detail}</small>
        </>
      ) : (
        <>
          <button
            type="button"
            className="catalogue-image"
            aria-label={ariaLabel}
            aria-description={restriction}
            aria-pressed={selected}
            onClick={onSelect}
            title={restriction}
          >
            <span className="ogm-font-sample" style={sampleStyle}>
              {sample}
            </span>
            {badges}
          </button>
          <span className="catalogue-name">{name}</span>
          <span className="catalogue-pack">{detail}</span>
        </>
      )}
    </div>
  );
}

type FontStyleControl = { pressed: boolean; onClick?: () => void };

export function GlassFontStyles({
  label,
  bold,
  italic,
}: {
  label: string;
  bold?: FontStyleControl;
  italic?: FontStyleControl;
}) {
  return (
    <span className="ogm-font-styles" role="group" aria-label={`${label} font style`}>
      {bold && (
        <GlassButton
          aria-label={`Bold ${label}`}
          tone={bold.pressed ? 'info' : 'glass'}
          pressed={bold.pressed}
          disabled={!bold.onClick}
          onClick={bold.onClick}
        >
          <b>B</b>
        </GlassButton>
      )}
      {italic && (
        <GlassButton
          aria-label={`Italic ${label}`}
          tone={italic.pressed ? 'info' : 'glass'}
          pressed={italic.pressed}
          disabled={!italic.onClick}
          onClick={italic.onClick}
        >
          <i>I</i>
        </GlassButton>
      )}
    </span>
  );
}
