import { Icon } from '../../../../components/Icon';
import { GlassOrb } from '../../../../components/glass';
import { USER_LIST_ENTRY } from '../canvas-catalogue';
import { GLASS_ROW_ENTRY, GRIP_ENTRY, PINNED_NAV_ENTRY, TABS_ENTRY } from '../navigation-catalogue';
import { CONTROLLER_ENTRY } from '../controller-catalogue';
import { POINTER_ENTRY } from '../pointer-catalogue';
import { lib, SegmentedDemo, type Collection } from './shared';

export const NAVIGATION_COLLECTION: Collection = {
  id: 'navigation',
  title: 'Navigation and lists',
  rule: 'Back is a GlassOrb top left on every screen but title and live play; sections switch with GlassSegmented; list items are GlassRow.',
  entries: [
    PINNED_NAV_ENTRY,
    TABS_ENTRY,
    GRIP_ENTRY,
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
    POINTER_ENTRY,
    CONTROLLER_ENTRY,
  ],
};
