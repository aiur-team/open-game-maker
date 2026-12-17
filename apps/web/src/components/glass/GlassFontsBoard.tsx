import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from 'react';
import { LicenceBadge, type LicenceKind } from './Catalogue';
import { CatalogueSearch } from './CatalogueSearch';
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

type Slot = 'title' | 'gameText';

/* The board's frames: NgFontsDesktop is .g.cat.wide, NgFonts .g.cat.phone, NgFontsLandscape plain .g.cat. */
const wideQuery = '(min-width: 1024px) and (min-height: 541px)';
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
  slot,
  onSlot,
  onBack,
  onSkip,
  onNext,
  preview,
  children,
}: {
  title: string;
  step: number;
  total: number;
  slot?: Slot;
  onSlot?(slot: Slot): void;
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
      <div className="ngf-body">
        {slot && onSlot && (
          <div className="seg" role="group" aria-label="Font to edit">
            {(['title', 'gameText'] as const).map((value) => (
              <button key={value} type="button" aria-pressed={slot === value} onClick={() => onSlot(value)}>
                {value === 'title' ? 'Title' : 'Game text'}
              </button>
            ))}
          </div>
        )}
        {children}
      </div>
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
  title,
  subtitle,
  image,
  titleStyle,
  subtitleStyle,
}: {
  title: string;
  subtitle: string;
  image?: string | null;
  titleStyle?: CSSProperties;
  subtitleStyle?: CSSProperties;
}) {
  return (
    <div className="cover fprev" role="img" aria-label={`${title}. ${subtitle}`}>
      {image && <img src={image} alt="" />}
      <div className="shade" />
      <div className="tx">
        <span className="ttl" style={titleStyle}>
          {title}
        </span>
        <span className="sb" style={subtitleStyle}>
          {subtitle}
        </span>
      </div>
    </div>
  );
}

export function FontsBoardSection({
  slot,
  label,
  active,
  styles,
  children,
}: {
  slot: Slot;
  label: string;
  active: boolean;
  styles?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="fsel" aria-label={`${label} font`} data-active={active}>
      <div className="lbl">
        <svg {...icon} width="14" height="14" strokeWidth="2.4">
          <path d={slot === 'title' ? 'M5 6V4h14v2M12 4v16M9 20h6' : 'M4 6h16M4 10h16M4 14h16M4 18h10'} />
        </svg>
        {label}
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
  return <CatalogueSearch {...props} className="gf search" buttonClassName="fb ic" />;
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

/** The board sizes each sample to its face (9 to 22 px): the largest size up to 22 px at which the widest word fits. */
export function fitSampleSize(widestAt22: number, available: number): number {
  if (!(widestAt22 > 0) || !(available > 0)) return 22;
  return Math.max(9, Math.min(22, Math.floor((22 * available) / widestAt22)));
}

export function FontsBoardTile({
  ref,
  name,
  sample,
  detail,
  sampleStyle,
  licence,
  openFontLicense = false,
  selected = false,
  restriction,
  onSelect,
  onFocus,
}: {
  ref?: Ref<HTMLDivElement>;
  name: string;
  sample: string;
  detail: string;
  sampleStyle?: CSSProperties;
  licence?: LicenceKind;
  openFontLicense?: boolean;
  selected?: boolean;
  restriction?: string;
  onSelect(): void;
  onFocus?(): void;
}) {
  const sampleRef = useRef<HTMLSpanElement>(null);
  const [size, setSize] = useState(22);
  const family = sampleStyle?.fontFamily;
  useLayoutEffect(() => {
    const span = sampleRef.current;
    const box = span?.parentElement;
    if (!span || !box) return;
    const probe = span.cloneNode() as HTMLSpanElement;
    Object.assign(probe.style, {
      position: 'absolute',
      visibility: 'hidden',
      fontSize: '22px',
      whiteSpace: 'nowrap',
      maxWidth: 'none',
    });
    box.append(probe);
    let widest = 0;
    for (const word of sample.split(/\s+/)) {
      probe.textContent = word;
      widest = Math.max(widest, probe.getBoundingClientRect().width);
    }
    probe.remove();
    const padding = getComputedStyle(box);
    setSize(
      fitSampleSize(widest, box.clientWidth - parseFloat(padding.paddingLeft) - parseFloat(padding.paddingRight)),
    );
  }, [sample, family]);
  return (
    <div ref={ref} className={selected ? 'tile ftile sel' : 'tile ftile'} onFocus={onFocus}>
      <button
        type="button"
        className="im"
        aria-label={name}
        aria-description={restriction}
        aria-pressed={selected}
        title={restriction}
        onClick={onSelect}
      >
        <span ref={sampleRef} className="smp" style={{ ...sampleStyle, fontSize: size }}>
          {sample}
        </span>
        {licence && <LicenceBadge kind={licence} className="lic" />}
        {openFontLicense && licence !== 'OFL' && <LicenceBadge kind="OFL" className="lic" />}
      </button>
      <span className="nm">{name}</span>
      <span className="pk">{detail}</span>
    </div>
  );
}
