import { Icon } from '../../../../components/Icon';
import { GlassOrb, GlassRow, GlassTag } from '../../../../components/glass';
import { lib, SegmentedDemo, type Collection } from './shared';

export const NAVIGATION_COLLECTION: Collection = {
  id: 'navigation',
  title: 'Navigation and lists',
  rule: 'Back is a GlassOrb top left on every screen but title and live play; sections switch with GlassSegmented; list items are GlassRow.',
  entries: [
    {
      id: 'glass-row',
      name: 'GlassRow',
      status: 'preferred',
      rule: 'A row in a list (settings, users, versions). Use the card material for a rimmed guide or file row.',
      importLine: lib('GlassRow'),
      exports: ['GlassRow'],
      material: 'glass',
      demo: () => (
        <div className="ui-demo-stack">
          <GlassRow>
            <span>Music</span>
            <GlassTag>On</GlassTag>
          </GlassRow>
          <GlassRow>
            <span>Effects</span>
            <GlassTag>Off</GlassTag>
          </GlassRow>
          <GlassRow material="card">
            <Icon name="download" />
            <span>ogm-deck-install.desktop</span>
          </GlassRow>
        </div>
      ),
    },
    {
      id: 'glass-tabs',
      name: 'GlassSegmented as tabs',
      status: 'preferred',
      rule: 'Switching sections of one screen.',
      importLine: lib('GlassSegmented'),
      exports: [],
      material: 'glass',
      demo: () => <SegmentedDemo label="Sections" />,
    },
    {
      id: 'nav-back',
      name: 'Back and menu orbs',
      status: 'preferred',
      rule: 'GlassOrb with arrowLeft top left, menu top right.',
      importLine: lib('GlassOrb'),
      exports: [],
      material: 'glass',
      demo: () => (
        <div className="ui-demo-bar">
          <GlassOrb aria-label="Back">
            <Icon name="arrowLeft" />
          </GlassOrb>
          <GlassOrb aria-label="Menu">
            <Icon name="menu" />
          </GlassOrb>
        </div>
      ),
    },
  ],
};
