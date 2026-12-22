import { Icon } from '../../../components/Icon';
import { GlassOrb, GlassPinnedNav, GlassRow, GlassTag } from '../../../components/glass';
import type { Entry } from './catalogue';

export const PINNED_NAV_ENTRY: Entry = {
  id: 'pinned-navigation',
  name: 'GlassPinnedNav',
  status: 'preferred',
  rule: 'Pin navigation over scrolling content. Its soft, transparent edge and empty space never intercept taps. Add ogm-pinned-nav-column when the header is held to a centred column: the edge still spans the window.',
  importLine: "import { GlassPinnedNav, GlassOrb } from '../components/glass';",
  exports: ['GlassPinnedNav'],
  material: 'glass',
  demo: () => (
    <div className="ui-demo-nav-scroll">
      <GlassPinnedNav className="ui-demo-pinned-nav">
        <GlassOrb aria-label="Back">
          <Icon name="arrowLeft" />
        </GlassOrb>
        <strong>Settings</strong>
        <GlassOrb aria-label="Menu">
          <Icon name="menu" />
        </GlassOrb>
      </GlassPinnedNav>
      {['Account', 'Sound', 'Display'].map((label) => (
        <GlassRow key={label}>{label}</GlassRow>
      ))}
    </div>
  ),
};

export const GLASS_ROW_ENTRY: Entry = {
  id: 'glass-row',
  name: 'GlassRow',
  status: 'preferred',
  rule: 'A row in a list (settings, users, versions). Use the card surface for dark rows, or the card material for a rimmed guide or file row.',
  importLine: "import { GlassRow } from '../components/glass';",
  exports: ['GlassRow'],
  material: 'glass',
  demo: () => (
    <div className="ui-demo-stack">
      <GlassRow>
        <span>Music</span>
        <GlassTag>On</GlassTag>
      </GlassRow>
      <GlassRow className="ogm-surface-card">
        <span>Effects</span>
        <GlassTag>Off</GlassTag>
      </GlassRow>
      <GlassRow material="card">
        <Icon name="download" />
        <span>ogm-deck-install.desktop</span>
      </GlassRow>
    </div>
  ),
};
