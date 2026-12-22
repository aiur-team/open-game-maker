import { useState } from 'react';
import {
  FontsBoardList,
  FontsBoardPreview,
  FontsBoardRow,
  FontsBoardScreen,
  FontsBoardSearch,
  FontsBoardSection,
  FontsBoardStyles,
  FontsBoardTabs,
} from '../../../components/glass';
import type { Entry } from './catalogue';

const faces = ['Alegreya', 'Spectral', 'VT323'];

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
        total={10}
        onBack={() => undefined}
        onSkip={() => undefined}
        onNext={() => undefined}
        preview={<FontsBoardPreview sample="Quest updated" />}
      >
        <FontsBoardSection
          styles={<FontsBoardStyles label="Game text" bold={{ pressed: bold, onClick: () => setBold(!bold) }} />}
        >
          <FontsBoardSearch
            value={query}
            onChange={setQuery}
            searchLabel="Search game text fonts"
            dictateLabel="Dictate game text font search"
            clearLabel="Clear game text font search"
          />
          <FontsBoardTabs
            label="Filter game text fonts"
            options={[
              { value: 'serif', label: 'Serif' },
              { value: 'pixel', label: 'Pixel' },
            ]}
            value={category}
            onChange={setCategory}
          />
          <FontsBoardList label="Game text choices">
            {faces.map((name) => (
              <FontsBoardRow
                key={name}
                name={name}
                sample="Quest updated"
                detail="Serif"
                selected={name === face}
                onSelect={() => setFace(name)}
              />
            ))}
          </FontsBoardList>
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
  'FontsBoardList',
  'FontsBoardRow',
];

export const FONTS_BOARD_ENTRY: Entry = {
  id: 'fonts-board',
  name: exports.join(' + '),
  status: 'use',
  rule: 'The NgFonts step adapted to a single game text font, with in-game text samples.',
  importLine: `import { ${exports.join(', ')} } from '../components/glass';`,
  exports,
  material: 'flat',
  demo: () => <FontsBoardDemo />,
};
