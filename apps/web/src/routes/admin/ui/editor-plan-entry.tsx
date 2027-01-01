import { GlassEditorPlan } from '../../../components/glass';
import '../../../components/glass/glass-editor-board.css';
import type { Entry } from './collections/shared';

const at = (x: number, y: number) => ({ x, y });

export const EDITOR_PLAN_ENTRY: Entry = {
  id: 'glass-editor-plan',
  name: 'GlassEditorPlan',
  status: 'use',
  rule: 'Only in the editor’s panel: a plan drawn from rows of cells, the creator’s own parts in colour.',
  importLine: "import { GlassEditorPlan } from '../components/glass';",
  exports: ['GlassEditorPlan', 'planColour'],
  material: 'flat',
  demo: () => (
    <div className="ui-demo-editor">
      <div className="ogm-board cat ev">
        <GlassEditorPlan
          label="Floor 3"
          rows={['S...  ..', '   .....', '      .E']}
          parts={[{ id: 'hall', name: 'Crypt hall', cells: [at(6, 0), at(7, 0), at(6, 1), at(7, 1)] }]}
          gaps={['No room for floors 7–9']}
          onPick={() => undefined}
        />
      </div>
    </div>
  ),
};
