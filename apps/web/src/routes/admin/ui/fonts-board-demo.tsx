import { useState } from 'react';
import {
  FontsBoardPreview,
  FontsBoardScreen,
  FontsBoardSearch,
  FontsBoardSection,
  FontsBoardStyles,
  FontsBoardTabs,
  FontsBoardTile,
} from '../../../components/glass';
import type { Entry } from './catalogue';

const faces = ['Cinzel', 'Alegreya', 'VT323'];

/** The ported NgFonts step, held inside the demo box (the transform contains its fixed frame). */
function FontsBoardDemo() {
  const [face, setFace] = useState(faces[0]);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string>();
  const [bold, setBold] = useState(false);
  return (
    <div style={{ position: 'relative', height: 560, overflow: 'hidden', transform: 'translateZ(0)' }}>
      <FontsBoardScreen
        title="Fonts"
        step={8}
        total={11}
        onBack={() => undefined}
        onSkip={() => undefined}
        onNext={() => undefined}
        preview={<FontsBoardPreview title="Dusk Helm" subtitle="A rogue-lite, fantasy, isometric game." />}
      >
        <FontsBoardSection
          slot="title"
          label="Title"
          active
          styles={<FontsBoardStyles label="Title" bold={{ pressed: bold, onClick: () => setBold(!bold) }} />}
        >
          <FontsBoardSearch
            value={query}
            onChange={setQuery}
            searchLabel="Search title fonts"
            dictateLabel="Dictate title font search"
            clearLabel="Clear title font search"
          />
          <FontsBoardTabs
            label="Filter title fonts"
            options={[
              { value: 'serif', label: 'Serif' },
              { value: 'pixel', label: 'Pixel' },
            ]}
            value={category}
            onChange={setCategory}
          />
          <div className="tiles">
            {faces.map((name) => (
              <FontsBoardTile
                key={name}
                name={name}
                sample="Dusk Helm"
                detail="Display"
                licence="OFL"
                selected={name === face}
                onSelect={() => setFace(name)}
              />
            ))}
          </div>
        </FontsBoardSection>
      </FontsBoardScreen>
    </div>
  );
}

const exports: [string, ...string[]] = [
  'FontsBoardScreen',
  'FontsBoardPreview',
  'FontsBoardSection',
  'FontsBoardStyles',
  'FontsBoardSearch',
  'FontsBoardTabs',
  'FontsBoardTile',
];

export const FONTS_BOARD_ENTRY: Entry = {
  id: 'fonts-board',
  name: exports.join(' + '),
  status: 'use',
  rule: 'The ported NgFonts step: its board markup and classes, used as they are.',
  importLine: `import { ${exports.join(', ')} } from '../components/glass';`,
  exports,
  material: 'flat',
  demo: () => <FontsBoardDemo />,
};
