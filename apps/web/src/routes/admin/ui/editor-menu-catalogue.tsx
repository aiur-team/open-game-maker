import { GlassActivityRow, GlassReviewRow } from '../../../components/glass';
import type { Entry } from './catalogue';

const images = ['/proto/art/dungeon.png', '/proto/art/town.png', '/proto/art/goblin-fight.webp'];
const noop = () => undefined;

export const editorMenuCatalogueItem: Entry = {
  id: 'editor-activity',
  name: 'GlassReviewRow, GlassActivityRow',
  status: 'use',
  rule: 'Open the review list from its thumbnail stack. Use compact work rows for ticket progress in the edit menu.',
  importLine: "import { GlassReviewRow, GlassActivityRow } from '../components/glass';",
  exports: ['GlassReviewRow', 'GlassActivityRow'],
  material: 'glass',
  demo: () => (
    <div className="ui-demo-stack">
      <GlassReviewRow
        title="3 need review"
        media={images.map((src) => (
          <img key={src} src={src} alt="" />
        ))}
        onClick={noop}
      />
      <GlassActivityRow
        compact
        title="Dusk and torch"
        thumbnail={images[0]}
        state="you"
        status="Waiting on you"
        progress={80}
        onSelect={noop}
      />
      <GlassActivityRow
        compact
        title="Forest road"
        thumbnail={images[1]}
        state="work"
        status="Working"
        progress={55}
        onSelect={noop}
      />
    </div>
  ),
};
