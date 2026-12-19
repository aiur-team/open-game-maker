import { GlassEditButton } from '../../../components/glass';
import type { Entry } from './catalogue';

export const EDIT_PENCIL_ENTRY: Entry = {
  id: 'edit-icon',
  name: 'GlassEditButton',
  status: 'preferred',
  rule: 'Every Edit action: the yellow create-tone circle with the edit pencil and the accessible name Edit. Never colour an Edit control on a screen.',
  importLine: "import { GlassEditButton } from '../components/glass';",
  exports: ['GlassEditButton'],
  material: 'glass',
  demo: () => (
    <div className="ui-demo-row">
      <GlassEditButton />
      <GlassEditButton size="sm" />
      <GlassEditButton disabled />
    </div>
  ),
};
