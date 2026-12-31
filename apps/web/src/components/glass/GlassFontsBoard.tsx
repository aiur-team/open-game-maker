import { useSyncExternalStore, type CSSProperties, type HTMLAttributes, type ReactNode, type Ref } from 'react';
import { apiMediaProps } from '../../lib/api/origin';
import { CatalogueIcon } from './CatalogueIcon';
import { CatalogueSearch } from './CatalogueSearch';
import { GlassMenu, GlassMenuItem } from './GlassChrome';
import './fonts-board.css';
import './fonts-board-layout.css';

/* The Fonts step, ported from docs/design/ux-canvas/project/NgFonts*.dc.html: the board's markup and class names
   (NgFonts.dc.html:17-19), styled by fonts-board.css. Accessible names keep the app's existing wording. */

const icon = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

/* The board's frames: NgFontsDesktop is .g.cat.wide, NgFonts .g.cat.phone, NgFontsLandscape plain .g.cat. */
const wideQuery = '(min-width: 1024px) and (min-height: 541px), (orientation: landscape) and (min-height: 541px)';
const landscapeQuery = '(orientation: landscape) and (max-height: 540px)';
const media = (query: string) => (typeof window.matchMedia === 'function' ? window.matchMedia(query) : undefined);
function frameClass(): string {
  if (media(wideQuery)?.matches) return 'wide';
  return media(landscapeQuery)?.matches ? '' : 'phone';
}
function subscribeFrame(change: () => void): () => void {
  const lists = [media(wideQuery), media(landscapeQuery)];
  for (const list of lists) list?.addEventListener('change', change);
  return () => {
    for (const list of lists) list?.removeEventListener('change', change);
  };
}

export function FontsBoardScreen({
  title,
  step,
  total,
  onBack,
  onSkip,
  onNext,
  preview,
  children,
}: {
  title: string;
  step: number;
  total: number;
  onBack(): void;
  onSkip(): void;
  onNext(): void;
  preview: ReactNode;
  children: ReactNode;
}) {
  const frame = useSyncExternalStore(subscribeFrame, frameClass, () => 'phone');
  return (
    <div className={`ngf g cat ${frame}`.trim()}>
      <div className="glows" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      <div className="top">
        <button type="button" className="gb round" aria-label="Back" onClick={onBack}>
          <svg {...icon} width="20" height="20" strokeWidth="2">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </button>
        <div className="ngf-head">
          <h1 className="h1">{title}</h1>
          <div className="dots" aria-label={`Step ${step} of ${total}`}>
            {Array.from({ length: total }, (_, index) => (
              <i key={index} className={index + 1 < step ? 'done' : index + 1 === step ? 'on' : undefined} />
            ))}
          </div>
        </div>
        <span className="sp" />
      </div>
      {preview}
      <div className="ngf-body">{children}</div>
      <div className="ngf-fade" aria-hidden="true" />
      <div className="ngf-act">
        <button type="button" className="gb" onClick={onSkip}>
          Skip
        </button>
        <button type="button" className="gb acc" aria-label="Next" onClick={onNext}>
          <svg {...icon} width="24" height="24" strokeWidth="2.4">
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        </button>
      </div>
    </div>
  );
}

export function FontsBoardPreview({
  sample,
  image,
  sampleStyle,
}: {
  sample: string;
  image?: string | null;
  sampleStyle?: CSSProperties;
}) {
  return (
    <div className="cover fprev" role="img" aria-label={sample}>
      {image && <img {...apiMediaProps(image)} alt="" />}
      <div className="shade" />
      <div className="tx">
        <span className="sb" style={sampleStyle}>
          {sample}
        </span>
      </div>
    </div>
  );
}

export function FontsBoardSection({ styles, children }: { styles?: ReactNode; children: ReactNode }) {
  return (
    <section className="fsel" aria-label="Game text font">
      <div className="lbl">
        <svg {...icon} width="14" height="14" strokeWidth="2.4">
          <path d="M4 6h16M4 10h16M4 14h16M4 18h10" />
        </svg>
        Game text
        {styles}
      </div>
      {children}
    </section>
  );
}

type FontStyleControl = { pressed: boolean; onClick?: () => void };

export function FontsBoardStyles({
  label,
  bold,
  italic,
}: {
  label: string;
  bold?: FontStyleControl;
  italic?: FontStyleControl;
}) {
  return (
    <span className="fsty" role="group" aria-label={`${label} font style`}>
      {bold && (
        <button
          type="button"
          className="gb"
          aria-label={`Bold ${label}`}
          aria-pressed={bold.pressed}
          disabled={!bold.onClick}
          onClick={bold.onClick}
        >
          <b>B</b>
        </button>
      )}
      {italic && (
        <button
          type="button"
          className="gb"
          aria-label={`Italic ${label}`}
          aria-pressed={italic.pressed}
          disabled={!italic.onClick}
          onClick={italic.onClick}
        >
          <i>I</i>
        </button>
      )}
    </span>
  );
}

export function FontsBoardSearch(props: {
  value: string;
  onChange(value: string): void;
  searchLabel: string;
  dictateLabel: string;
  clearLabel: string;
}) {
  /* The board's own search glyph (NgFonts.dc.html:19), without CatalogueIcon's optical offset. */
  const search = (
    <svg {...icon} width="20" height="20" strokeWidth="2">
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </svg>
  );
  return <CatalogueSearch {...props} className="gf search" buttonClassName="fb ic" icon={search} />;
}

export function FontsBoardTabs({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: string; label: string }[];
  value?: string;
  onChange(value: string | undefined): void;
}) {
  return (
    <div className="tabs" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="gb"
          aria-pressed={value === option.value}
          onClick={() => onChange(value === option.value ? undefined : option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** One connected list, like the music rows, in as many columns as fit. `more` follows it in the same scroll area. */
export function FontsBoardList({
  label,
  more,
  children,
  ...region
}: HTMLAttributes<HTMLDivElement> & { label: string; more?: ReactNode }) {
  return (
    <div {...region} className="fonts" role="region" aria-label={label}>
      <GlassMenu label="Fonts" layout="list" className="flist">
        {children}
      </GlassMenu>
      {more}
    </div>
  );
}

export function FontsBoardRow({
  ref,
  name,
  sample,
  detail,
  sampleStyle,
  loading = false,
  selected = false,
  restriction,
  onSelect,
  onFocus,
}: {
  ref?: Ref<HTMLButtonElement>;
  name: string;
  sample: string;
  detail: string;
  sampleStyle?: CSSProperties;
  /** The sample's font is on its way: hold its place rather than draw it in another font. */
  loading?: boolean;
  selected?: boolean;
  restriction?: string;
  onSelect(): void;
  onFocus?(): void;
}) {
  return (
    <GlassMenuItem
      ref={ref}
      className="frow"
      aria-label={name}
      aria-description={restriction}
      aria-pressed={selected}
      title={restriction}
      onClick={onSelect}
      onFocus={onFocus}
    >
      <span className="ftx">
        <span className="smp" data-loading={loading || undefined} style={sampleStyle}>
          {sample}
        </span>
        <span className="nm">
          {name} <span className="pk">{detail}</span>
        </span>
      </span>
      {selected && (
        <span className="fck">
          <CatalogueIcon name="check" size={16} />
        </span>
      )}
    </GlassMenuItem>
  );
}
