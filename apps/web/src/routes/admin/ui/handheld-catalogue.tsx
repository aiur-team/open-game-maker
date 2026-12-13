import { useState } from 'react';

import { Icon } from '../../../components/Icon';
import {
  GlassChecklistMark,
  GlassOption,
  GlassPictureSteps,
  GlassRow,
  GlassRowButton,
  GlassRowList,
  GlassStatus,
} from '../../../components/glass';
import type { Entry } from './catalogue';

const lib = (...names: string[]) => `import { ${names.join(', ')} } from '../components/glass';`;

function OptionDemo() {
  const [picked, setPicked] = useState('rpg');
  return (
    <div className="ui-demo-row">
      {(['rpg', 'puzzle', 'racing'] as const).map((name) => (
        <GlassOption
          key={name}
          label={name === 'rpg' ? 'RPG' : name[0]!.toUpperCase() + name.slice(1)}
          icon={<Icon name={name === 'rpg' ? 'edit' : `ng-${name}`} />}
          selected={picked === name}
          accent="create"
          onClick={() => setPicked(name)}
        />
      ))}
    </div>
  );
}

export const OPTION_ENTRY: Entry = {
  id: 'glass-option',
  name: 'GlassOption',
  status: 'use',
  rule: 'A pick among a few named options with an icon (New Game style, genre).',
  importLine: lib('GlassOption'),
  exports: ['GlassOption'],
  material: 'glass',
  demo: () => <OptionDemo />,
};

export const DEVICE_OPTION_ENTRY: Entry = {
  id: 'glass-device-option',
  name: 'GlassOption for devices',
  status: 'use',
  rule: 'A device pick uses a line icon and may show an unavailable badge.',
  importLine: lib('GlassOption', 'GlassStatus'),
  exports: [],
  material: 'glass',
  demo: () => (
    <div className="ui-demo-row">
      <GlassOption label="Miyoo Mini Flip" icon={<Icon name="versus" />} accent="go" material="device" />
      <GlassOption
        label="Steam Deck"
        icon={<Icon name="versus" />}
        badge={<GlassStatus tone="wait">Soon</GlassStatus>}
        accent="go"
        material="device"
        aria-disabled
      />
    </div>
  ),
};

export const ROW_LIST_ENTRY: Entry = {
  id: 'glass-row-list',
  name: 'GlassRowList',
  status: 'use',
  rule: 'A single rim around related rows. Use GlassRowButton for an inline action.',
  importLine: lib('GlassRowList', 'GlassRow', 'GlassRowButton', 'GlassChecklistMark'),
  exports: ['GlassRowList', 'GlassRowButton', 'GlassChecklistMark'],
  material: 'glass',
  demo: () => (
    <GlassRowList>
      <GlassRow data-state="pass">
        <GlassChecklistMark state="pass" />
        <span className="ogm-list-title">Game type</span>
        <span className="ogm-list-value">Canvas 2D</span>
      </GlassRow>
      <GlassRow data-state="fail">
        <GlassChecklistMark state="fail" />
        <span className="ogm-list-title">Rights</span>
        <span className="ogm-list-value">2 packs</span>
      </GlassRow>
      <GlassRowButton>
        <span className="ogm-list-title">Card system</span>
        <span className="ogm-list-value">spruceOS</span>
        <Icon name="caretRight" />
      </GlassRowButton>
    </GlassRowList>
  ),
};

export const PICTURE_STEPS_ENTRY: Entry = {
  id: 'glass-picture-steps',
  name: 'GlassPictureSteps',
  status: 'use',
  rule: 'An ordered guide with a picture and short instruction for every step.',
  importLine: lib('GlassPictureSteps'),
  exports: ['GlassPictureSteps'],
  material: 'glass',
  demo: () => (
    <GlassPictureSteps
      aria-label="Installation steps"
      steps={[
        { title: 'Unzip to the card', image: '/handheld/guide-1-spruce.webp', imageAlt: 'App and OGM folders' },
        {
          title: 'Card into the Flip',
          image: '/handheld/guide-2-spruce.webp',
          imageAlt: 'The SD card slides in',
        },
      ]}
    />
  ),
};
