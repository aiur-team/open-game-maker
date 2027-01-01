import { useState } from 'react';

import { Icon } from '../../../components/Icon';
import {
  GlassGrip,
  GlassOrb,
  GlassPinnedFoot,
  GlassPinnedNav,
  GlassRow,
  GlassTabs,
  GlassTag,
} from '../../../components/glass';
import type { Entry } from './catalogue';

export const PINNED_NAV_ENTRY: Entry = {
  id: 'pinned-navigation',
  name: 'GlassPinnedNav',
  status: 'preferred',
  rule: 'Pin navigation over scrolling content. Its soft, transparent edge and empty space never intercept taps. Add ogm-pinned-nav-column when the header is held to a centred column: the edge still spans the window. GlassPinnedFoot is the same band at the bottom of a list that goes on, with a button that shows more of it. material="canvas" is for a page whose board has no glass rim: the app’s Menu orb takes the canvas’s plain edge too.',
  importLine: "import { GlassPinnedNav, GlassPinnedFoot, GlassOrb } from '../components/glass';",
  exports: ['GlassPinnedNav', 'GlassPinnedFoot'],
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
      <GlassPinnedFoot className="ui-demo-pinned-foot">
        <GlassOrb size="sm" aria-label="Show more">
          <Icon name="caretDown" />
        </GlassOrb>
      </GlassPinnedFoot>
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

const TABS = [
  { to: '/settings/account', icon: <Icon name="person" />, label: 'Account' },
  { to: '/settings/agents', icon: <Icon name="agent" />, label: 'Agents' },
  { to: '/settings/budget', icon: <Icon name="energy" />, label: 'Budget' },
];

export const TABS_ENTRY: Entry = {
  id: 'glass-page-tabs',
  name: 'GlassTabs',
  status: 'preferred',
  rule: 'The pages of one place, each with its own address (Settings). A strip under the title on a phone, a rail on the left on everything wider. Sections inside one page switch with GlassSegmented.',
  importLine: "import { GlassTabs } from '../components/glass';",
  exports: ['GlassTabs'],
  material: 'glass',
  demo: () => <GlassTabs label="Demo pages" tabs={TABS} />,
};

function GripDemo() {
  const [rows, setRows] = useState(['First', 'Second', 'Third']);
  return (
    <div>
      {rows.map((row, index) => (
        <GlassRow key={row} data-grip-row>
          <GlassGrip
            label={`Move ${row}`}
            index={index}
            count={rows.length}
            onMove={(to) => {
              const next = rows.filter((each) => each !== row);
              next.splice(to, 0, row);
              setRows(next);
            }}
          />
          {row}
        </GlassRow>
      ))}
    </div>
  );
}

export const GRIP_ENTRY: Entry = {
  id: 'glass-grip',
  name: 'GlassGrip',
  status: 'preferred',
  rule: 'The handle of a row in a short list whose order is a setting. Drag it, or press it and use the arrow keys or the D-pad; press again to put the row down. The row carries data-grip-row.',
  importLine: "import { GlassGrip } from '../components/glass';",
  exports: ['GlassGrip'],
  material: 'glass',
  demo: () => <GripDemo />,
};
