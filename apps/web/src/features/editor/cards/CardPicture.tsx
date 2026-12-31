import { useState, type ComponentProps } from 'react';

import type { AssetBrowserItem } from '../../../components/glass';
import { CatalogueTileImage } from '../../../components/glass/Catalogue';
import '../../../components/glass/glass-editor-place.css';
import { EditorIcon } from '../shell';

/** The picture on a card, or the line art `icon` where there is none or it does not load. */
export function CardPicture({
  image,
  imageMode,
  icon,
  className = 'im',
}: Pick<AssetBrowserItem, 'image' | 'imageMode'> & {
  icon: ComponentProps<typeof EditorIcon>['name'];
  /** The square it is in: a card's, or `ab-art` at the start of a row. */
  className?: string;
}) {
  const [broken, setBroken] = useState<string>();
  return (
    <span className={className}>
      {image && image !== broken ? (
        <CatalogueTileImage
          key={image}
          src={image}
          className={imageMode === 'pixel' ? 'px' : 'mdl'}
          onError={() => setBroken(image)}
        />
      ) : (
        <span className="more">
          <EditorIcon name={icon} size={28} />
        </span>
      )}
    </span>
  );
}
