import { Icon } from '../../../../components/Icon';
import { GlassLoadingRows, GlassMenuProgressOrb, GlassOrb } from '../../../../components/glass';
import { USER_LIST_ENTRY } from '../canvas-catalogue';
import { GLASS_ROW_ENTRY, PINNED_NAV_ENTRY } from '../navigation-catalogue';
import { POINTER_ENTRY } from '../pointer-catalogue';
import { lib, SegmentedDemo, type Collection } from './shared';

export const NAVIGATION_COLLECTION: Collection = {
  id: 'navigation',
  title: 'Navigation and lists',
  rule: 'Back is a GlassOrb top left on every screen but title and live play; sections switch with GlassSegmented; list items are GlassRow.',
  entries: [
    PINNED_NAV_ENTRY,
    GLASS_ROW_ENTRY,
    USER_LIST_ENTRY,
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
    {
      id: 'loading-rows',
      name: 'Loading rows',
      status: 'preferred',
      rule: 'Preserve the shape of a list while its content is loading.',
      importLine: lib('GlassLoadingRows'),
      exports: ['GlassLoadingRows'],
      material: 'flat',
      demo: () => <GlassLoadingRows label="Loading tasks…" />,
    },
    {
      id: 'menu-progress-orb',
      name: 'Menu progress orb',
      status: 'preferred',
      rule: 'Keep the menu available with its current progress and task badge.',
      importLine: lib('GlassMenuProgressOrb'),
      exports: ['GlassMenuProgressOrb'],
      material: 'glass',
      demo: () => <GlassMenuProgressOrb aria-label="Menu" percent={55} badge={1} />,
    },
    {
      id: 'quiet-orb',
      name: 'Quiet icon action',
      status: 'preferred',
      rule: 'Use the quiet 44 px orb for a secondary action inside a content row.',
      importLine: lib('GlassOrb'),
      exports: [],
      material: 'flat',
      demo: () => (
        <GlassOrb tone="quiet" aria-label="Dismiss">
          <Icon name="close" />
        </GlassOrb>
      ),
    },
    POINTER_ENTRY,
  ],
};
