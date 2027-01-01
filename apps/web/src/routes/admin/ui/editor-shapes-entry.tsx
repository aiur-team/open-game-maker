import { GlassEditorShapes } from '../../../components/glass';
import '../../../components/glass/glass-editor-board.css';
import type { Entry } from './collections/shared';

const SHAPES = [
  { id: 'temple', label: 'Temple', rows: ['.###.', '.###.', '#####', '#####'] },
  { id: 'bend', label: 'Bend', rows: ['k###', 'k#..', 'k#..'] },
];

export const EDITOR_SHAPES_ENTRY: Entry = {
  id: 'glass-editor-shapes',
  name: 'GlassEditorShapes',
  status: 'use',
  rule: 'Only in the editor’s panel: what something new can start from, drawn from rows of cells. No pictures.',
  importLine: "import { GlassEditorShapes } from '../components/glass';",
  exports: ['GlassEditorShapes'],
  material: 'flat',
  demo: () => (
    <div className="ui-demo-editor">
      <div className="ogm-board cat ev">
        <GlassEditorShapes shapes={SHAPES} onPick={() => undefined} />
      </div>
    </div>
  ),
};
