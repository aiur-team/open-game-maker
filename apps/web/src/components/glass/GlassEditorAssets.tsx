import { GlassButton, GlassInput } from './Glass';
import './glass-editor-assets.css';

export function GlassEditorSearch({ value, onValueChange }: { value: string; onValueChange(value: string): void }) {
  return (
    <div className="ogm-editor-search">
      <svg
        viewBox="0 0 24 24"
        width="20"
        height="20"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <circle cx="11" cy="11" r="6.5" />
        <path d="M16 16l4.5 4.5" />
      </svg>
      <GlassInput
        type="search"
        aria-label="Search assets"
        placeholder="Search"
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
      />
    </div>
  );
}

export function GlassEditorChip({ label, selected, onPick }: { label: string; selected: boolean; onPick(): void }) {
  return (
    <GlassButton className="ogm-editor-chip" tone="ghost" pressed={selected} onClick={onPick}>
      {label}
    </GlassButton>
  );
}

export function GlassEditorThumbnail({
  label,
  url,
  selected,
  onPick,
}: {
  label: string;
  url?: string;
  selected: boolean;
  onPick(): void;
}) {
  return (
    <GlassButton
      className="ogm-editor-thumbnail"
      tone="ghost"
      aria-label={label}
      title={label}
      pressed={selected}
      onClick={onPick}
    >
      {url ? <img src={url} alt="" loading="lazy" draggable={false} /> : <span>{label}</span>}
    </GlassButton>
  );
}
