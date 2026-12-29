import { SettingsList } from '../settings/SettingsList';
import type { EditorPanelProps } from '../shell';

/** A chip of the game's own settings and actions (V2LokiTuning.dc.html and its Landscape and Desktop). */
export default function Controls({ category, subcategory }: EditorPanelProps<'controls'>) {
  const { id, controls, actions, presets } = subcategory;
  return <SettingsList id={`${category.id}/${id}`} {...{ controls, actions, presets }} />;
}
