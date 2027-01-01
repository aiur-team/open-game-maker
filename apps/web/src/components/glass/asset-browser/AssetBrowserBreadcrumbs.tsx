import type { FocusEvent, KeyboardEvent, Ref } from 'react';
import { CatalogueIcon } from '../CatalogueIcon';
import { GlassButton } from '../Glass';
import { categoryTitle } from './category-title';
import type { GlassAssetBrowserProps } from './types';

function revealFocusedBreadcrumb(event: FocusEvent<HTMLButtonElement>) {
  const button = event.currentTarget;
  if (!button.matches(':focus-visible')) return;
  requestAnimationFrame(() => {
    if (button.isConnected && button.ownerDocument.activeElement === button && button.matches(':focus-visible'))
      button.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  });
}

function scrollLongBreadcrumb(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  const nav = event.currentTarget.closest('nav');
  if (!nav || event.currentTarget.offsetWidth <= nav.clientWidth) return;
  const atStart = nav.scrollLeft <= 0;
  const atEnd = nav.scrollLeft >= nav.scrollWidth - nav.clientWidth - 1;
  if ((event.key === 'ArrowLeft' && atStart) || (event.key === 'ArrowRight' && atEnd)) return;
  event.preventDefault();
  event.stopPropagation();
  nav.scrollBy({ left: event.key === 'ArrowLeft' ? -80 : 80 });
}

export function AssetBrowserBreadcrumbs({
  breadcrumbs,
  navRef,
  pathKey,
  surface,
  audioLayout,
}: {
  breadcrumbs: GlassAssetBrowserProps['breadcrumbs'];
  navRef: Ref<HTMLElement>;
  pathKey: string;
  surface: GlassAssetBrowserProps['surface'];
  audioLayout: GlassAssetBrowserProps['audioLayout'];
}) {
  const middleCrumb = breadcrumbs.length > 3 ? breadcrumbs.length - 3 : 0;
  return (
    <nav className="asset-browser-crumbs" aria-label="Breadcrumbs" ref={navRef}>
      {breadcrumbs.map((crumb, index) => (
        <span
          className="asset-browser-crumb-step"
          data-collapsed={(index > 0 && index < middleCrumb) || undefined}
          key={`${index}:${crumb.id}`}
        >
          {index !== 0 && <CatalogueIcon name="chevronRight" size={14} asDrawn />}
          <GlassButton
            className="asset-browser-crumb"
            aria-current={index === breadcrumbs.length - 1 ? 'page' : undefined}
            aria-label={categoryTitle(crumb.label)}
            tone="ghost"
            size="sm"
            embedded
            onClick={crumb.onClick}
            onFocus={revealFocusedBreadcrumb}
            onKeyDown={scrollLongBreadcrumb}
          >
            {index === 0 && homeIcon(surface, audioLayout) && <CatalogueIcon name="grid" size={16} />}
            {index > 0 && index === middleCrumb && (
              <span className="asset-browser-crumb-short" aria-hidden="true">
                <CatalogueIcon name="more" size={16} />
              </span>
            )}
            <span
              key={pathKey}
              className={
                index === 0 && middleCrumb > 0
                  ? 'asset-browser-deep-home'
                  : index > 0 && index === middleCrumb
                    ? 'asset-browser-crumb-full'
                    : undefined
              }
            >
              {crumb.label === 'SSI (SmallScaleInt)' ? 'SSI' : categoryTitle(crumb.label)}
            </span>
          </GlassButton>
        </span>
      ))}
    </nav>
  );
}

/** The Catalogue's and New Game sound's boards draw a grid before Assets; New Game's Assets (ABNewGame) does not. */
function homeIcon(surface: GlassAssetBrowserProps['surface'], audioLayout: boolean | undefined): boolean {
  return surface !== 'newgame' || !!audioLayout;
}
