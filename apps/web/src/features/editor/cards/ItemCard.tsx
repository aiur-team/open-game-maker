import type { ComponentProps } from 'react';

import type { EditorItem } from '@ogm/contracts/browser';

import { GlassBoardButton } from '../../../components/glass';
import { previewUrl } from '../../../routes/catalogue/api';
import { useEditorAssets } from '../EditorAssetPicker';
import { EditorIcon, useEditorShell } from '../shell';

/** A card for one of the game's own things: its catalogue picture, or without one the line art `icon`. */
export function ItemCard({
  item,
  icon,
  ...button
}: { item: EditorItem; icon: ComponentProps<typeof EditorIcon>['name'] } & Omit<
  ComponentProps<typeof GlassBoardButton>,
  'aria-label' | 'children' | 'className'
>) {
  const { gameId } = useEditorShell();
  const { data } = useEditorAssets(gameId, item.asset !== undefined);
  const assets = [...(data?.assets.map(({ asset }) => asset) ?? []), ...(data?.used ?? [])];
  const asset = item.asset && assets.find((entry) => entry?.id === item.asset);
  const picture = asset && previewUrl(asset);
  return (
    <div className="ab-cell">
      <GlassBoardButton {...button} className="tile ab-asset" aria-label={item.label}>
        <span className="im">
          {picture ? (
            <img className="mdl" src={picture} alt="" />
          ) : (
            <span className="more">
              <EditorIcon name={icon} size={28} />
            </span>
          )}
        </span>
        <span className="nm">{item.label}</span>
      </GlassBoardButton>
    </div>
  );
}
