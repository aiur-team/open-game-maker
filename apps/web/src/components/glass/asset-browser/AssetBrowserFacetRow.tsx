import { CatalogueIcon } from '../CatalogueIcon';
import { GlassButton } from '../Glass';
import { categoryTitle } from './category-title';
import type { AssetBrowserFacet } from './types';

export function AssetBrowserFacetRow({
  facet,
  categoryLabels,
}: {
  facet: AssetBrowserFacet;
  categoryLabels?: boolean;
}) {
  return (
    <div
      className="asset-browser-facets"
      role="group"
      aria-label={categoryLabels ? categoryTitle(facet.label) : facet.label}
    >
      {facet.icon && <CatalogueIcon name={facet.icon === 'view' ? 'layers' : 'camera'} size={20} asDrawn />}
      {facet.options.map((option) => (
        <GlassButton key={option.id} size="sm" aria-pressed={option.selected} onClick={option.onClick}>
          {categoryLabels ? categoryTitle(option.label) : option.label}
        </GlassButton>
      ))}
    </div>
  );
}
