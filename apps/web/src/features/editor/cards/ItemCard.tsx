import type { ComponentProps } from 'react';

import { GlassBoardButton, type AssetBrowserItem } from '../../../components/glass';
import { CardPicture } from './CardPicture';

/** A card for one of the game's own things: its picture, or without one the line art `icon`. */
export function ItemCard({
  item: { name, image, imageMode },
  icon,
  ...button
}: { item: AssetBrowserItem; icon: ComponentProps<typeof CardPicture>['icon'] } & Omit<
  ComponentProps<typeof GlassBoardButton>,
  'aria-label' | 'children' | 'className'
>) {
  return (
    <div className="ab-cell">
      <GlassBoardButton {...button} className="tile ab-asset" aria-label={name}>
        <CardPicture image={image} imageMode={imageMode} icon={icon} />
        <span className="nm">{name}</span>
      </GlassBoardButton>
    </div>
  );
}
