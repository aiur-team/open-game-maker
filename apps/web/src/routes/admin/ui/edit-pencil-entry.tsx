import { Icon } from '../../../components/Icon';
import { GlassOrb } from '../../../components/glass';
import type { Entry } from './catalogue';

export const EDIT_PENCIL_ENTRY: Entry = {
  id: 'edit-icon',
  name: 'Edit pencil',
  status: 'preferred',
  rule: 'Use <Icon name="edit" /> for the pencil. Label icon-only Edit actions with aria-label="Edit".',
  importLine: "import { Icon } from '../components/Icon';",
  exports: [],
  material: 'glass',
  demo: () => (
    <div className="ui-demo-row">
      <GlassOrb aria-label="Edit">
        <Icon name="edit" />
      </GlassOrb>
    </div>
  ),
};
