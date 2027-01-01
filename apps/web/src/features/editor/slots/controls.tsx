import { SearchAssets } from '../SearchAssets';
import { SettingsList } from '../settings/SettingsList';
import type { EditorPanelProps } from '../shell';

/**
 * A chip of the game's own settings and actions (V2LokiTuning.dc.html and its Landscape and Desktop). Beside a canvas
 * the header keeps its search (prototypes/ui/editor-presets).
 */
export default function Controls({ category, subcategory }: EditorPanelProps<'controls'>) {
  const { id, controls, actions, presets, dials } = subcategory;
  return (
    <>
      {category.canvas ? <SearchAssets path={[]} /> : null}
      <SettingsList id={`${category.id}/${id}`} {...{ controls, actions, presets, dials }} />
    </>
  );
}
