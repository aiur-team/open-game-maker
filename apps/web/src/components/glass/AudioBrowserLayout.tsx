import { Fragment, type ReactNode } from 'react';
import { activateGlassOnEnter } from './activation';
import { CatalogueIcon } from './CatalogueIcon';
import { GlassButton, GlassOrb, GlassPane } from './Glass';
import './audio-browser.css';

type Crumb = { label: string; icon?: string; onClick?(): void };
type SelectionBar = {
  count: number;
  covers: readonly string[];
  onClear(): void;
  onAllow?(): void;
  onDislike?(): void;
  onMessage?(): void;
  messageLabel: string;
};

export function AudioBrowserLayout({
  breadcrumbs,
  tools,
  sortLabel,
  sortText,
  onSort,
  filtersActive,
  onFilter,
  bar,
  children,
}: {
  breadcrumbs: readonly Crumb[];
  tools: boolean;
  sortLabel: string;
  sortText?: string;
  onSort(): void;
  filtersActive: boolean;
  onFilter(): void;
  bar?: SelectionBar;
  children: ReactNode;
}) {
  return (
    <section className="ogm-audio-browser" aria-label="Sound browser" onKeyDown={activateGlassOnEnter}>
      <div className="ogm-audio-browser-nav">
        <nav className="ogm-audio-crumbs" aria-label="Breadcrumbs">
          {breadcrumbs.map(({ label, icon, onClick }, index) => (
            <Fragment key={label}>
              {index > 0 && <CatalogueIcon name="chevronRight" size={14} />}
              {onClick ? (
                <GlassButton
                  className="ogm-audio-crumb"
                  tone="ghost"
                  embedded
                  size="sm"
                  aria-label={label}
                  onClick={onClick}
                  onKeyDown={activateGlassOnEnter}
                >
                  {icon ? <CatalogueIcon name={icon} size={16} /> : label}
                </GlassButton>
              ) : (
                <span className="ogm-audio-crumb" aria-current="page">
                  {label}
                </span>
              )}
            </Fragment>
          ))}
        </nav>
        {tools && (
          <div className="ogm-audio-tools">
            <GlassOrb
              size="sm"
              tone={filtersActive ? 'info' : undefined}
              aria-label="Filters"
              aria-haspopup="dialog"
              onClick={onFilter}
              onKeyDown={activateGlassOnEnter}
            >
              <CatalogueIcon name="filter" size={18} />
            </GlassOrb>
            {sortText ? (
              <GlassButton
                size="sm"
                className="ogm-audio-sort-text"
                tone="info"
                aria-label={sortLabel}
                onClick={onSort}
                onKeyDown={activateGlassOnEnter}
              >
                {sortText}
              </GlassButton>
            ) : (
              <GlassOrb size="sm" aria-label={sortLabel} onClick={onSort} onKeyDown={activateGlassOnEnter}>
                <CatalogueIcon name="sort" size={18} />
              </GlassOrb>
            )}
          </div>
        )}
      </div>
      <div className="ogm-audio-albums">{children}</div>
      {bar && <AudioSelectionBar {...bar} />}
    </section>
  );
}

function AudioSelectionBar({ count, covers, onClear, onAllow, onDislike, onMessage, messageLabel }: SelectionBar) {
  return (
    <GlassPane className="ogm-audio-selection" role="group" aria-label="Selected sounds">
      {covers.length > 0 && (
        <div className="ogm-audio-selection-covers" aria-hidden="true">
          {covers.map((cover, index) => (
            <img key={`${cover}:${index}`} src={cover} alt="" />
          ))}
        </div>
      )}
      <span className="ogm-audio-selection-count" aria-live="polite" aria-label={`${count} selected`}>
        {count}
      </span>
      <GlassOrb size="sm" aria-label="Clear the selection" onClick={onClear} onKeyDown={activateGlassOnEnter}>
        <CatalogueIcon name="close" size={20} />
      </GlassOrb>
      {onDislike && (
        <GlassOrb
          tone="danger"
          size="sm"
          aria-label="Thumbs down on the selection"
          onClick={onDislike}
          onKeyDown={activateGlassOnEnter}
        >
          <CatalogueIcon name="dislike" size={20} />
        </GlassOrb>
      )}
      {onAllow && (
        <GlassOrb
          tone="go"
          size="sm"
          aria-label="Thumbs up on the selection"
          onClick={onAllow}
          onKeyDown={activateGlassOnEnter}
        >
          <CatalogueIcon name="like" size={20} />
        </GlassOrb>
      )}
      {onMessage && (
        <GlassOrb
          tone="info"
          size="sm"
          aria-label={messageLabel}
          aria-haspopup="dialog"
          onClick={onMessage}
          onKeyDown={activateGlassOnEnter}
        >
          <CatalogueIcon name="message" size={20} />
        </GlassOrb>
      )}
    </GlassPane>
  );
}
