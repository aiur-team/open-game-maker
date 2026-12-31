import { Icon } from '../../../components/Icon';
import { CatalogueIcon, GlassButton, GlassMenuItem, GlassOrb, GlassPane, GlassSheet } from '../../../components/glass';
import { lib, Row, type Entry } from './collections/shared';

/* Light (plus) and dark (minus) on a circle's edge by how far down it is, from the creator's picture of 2026-12-30
   (ticket 5022). e2e/glass-edge.spec.ts measures the same numbers on a drawn circle. */
const TARGET =
  '0% +.78, 2% +.59, 7% +.36, 15% +.14, 25% -.06, 50% -.22, 75% -.06, 85% +.13, 93% +.28, 98% +.39, 100% +.53';

export const GLASS_EDGE_ENTRY: Entry = {
  id: 'glass-edge',
  name: 'Glass edge (component.rim)',
  status: 'preferred',
  rule: `The one edge of every glass part, 1px wide: light at the top and bottom, dark thin sides. Flat parts never get it. Target on a circle, from its top to its bottom: ${TARGET}.`,
  importLine: lib('GlassOrb', 'GlassButton', 'GlassPane', 'GlassSheet'),
  exports: [],
  material: 'glass',
  demo: () => (
    <>
      {(['dark', 'colour', 'light'] as const).map((ground) => (
        <div key={ground} className={`ui-ground is-${ground}`}>
          <Row>
            <GlassOrb aria-label={`Back, ${ground}`}>
              <Icon name="arrowLeft" />
            </GlassOrb>
            <GlassOrb aria-label={`Menu, ${ground}`} overArtwork>
              <CatalogueIcon name="menu" size={22} />
            </GlassOrb>
            <GlassButton>Edit</GlassButton>
            <GlassPane surface="card" className="ui-demo-card">
              Card
            </GlassPane>
          </Row>
          <div className="ui-demo-frame">
            <GlassSheet placement="bottom">
              <GlassMenuItem>Sheet row</GlassMenuItem>
            </GlassSheet>
          </div>
        </div>
      ))}
    </>
  ),
};
