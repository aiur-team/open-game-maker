import { Icon } from '../../../../components/Icon';
import { GlassActivityBanner, GlassCover, GlassPane, GlassTag } from '../../../../components/glass';
import { EMPTY_STATE_ENTRY } from '../canvas-catalogue';
import { lib, Row, type Collection } from './shared';

export const CARDS_COLLECTION: Collection = {
  id: 'cards',
  title: 'Cards and panels',
  rule: 'Every surface that groups content is a GlassPane; a picture card is a GlassCover. Never a div with its own blur and border.',
  entries: [
    {
      id: 'glass-pane',
      name: 'GlassPane',
      status: 'preferred',
      rule: 'Cards, groups and floating panels. strong for text-heavy panels; tint only for a state.',
      importLine: lib('GlassPane'),
      exports: ['GlassPane'],
      material: 'glass',
      demo: () => (
        <Row>
          <GlassPane className="ui-demo-card">Pane</GlassPane>
          <GlassPane strong className="ui-demo-card">
            Strong
          </GlassPane>
          <GlassPane tint="go" className="ui-demo-card">
            Tint
          </GlassPane>
        </Row>
      ),
    },
    {
      id: 'glass-cover',
      name: 'GlassCover',
      status: 'preferred',
      rule: 'A game or asset shown by its picture, wide or phone aspect.',
      importLine: lib('GlassCover'),
      exports: ['GlassCover'],
      material: 'flat',
      demo: () => (
        <div className="ui-demo-cover">
          <GlassCover title="Goblin Cellar" image="/proto/art/goblin-play.webp" badges={<GlassTag>New</GlassTag>} />
        </div>
      ),
    },
    EMPTY_STATE_ENTRY,
    {
      id: 'glass-activity-banner',
      name: 'GlassActivityBanner',
      status: 'use',
      rule: 'One line of live work that opens its detail (build running).',
      importLine: lib('GlassActivityBanner'),
      exports: ['GlassActivityBanner'],
      material: 'glass',
      demo: () => (
        <GlassActivityBanner endIcon={<Icon name="caretRight" />}>Building Goblin Cellar</GlassActivityBanner>
      ),
    },
  ],
};
