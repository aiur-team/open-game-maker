import { SettingsList } from '../settings/SettingsList';
import type { EditorPanelProps } from '../shell';

/** A chip of the game's own settings and actions (V2LokiTuning.dc.html and its Landscape and Desktop). */
export default function Controls({ subcategory }: EditorPanelProps<'controls'>) {
  return <SettingsList controls={subcategory.controls} actions={subcategory.actions} />;
}
