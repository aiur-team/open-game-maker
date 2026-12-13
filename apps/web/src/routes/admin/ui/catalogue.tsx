import { Icon } from '../../../components/Icon';
import { Pill } from '../../../components/Pill';
import {
  GlassActivityRow,
  GlassButton,
  GlassOption,
  GlassOrb,
  GlassProgress,
  GlassResourceChip,
  GlassResourceMeter,
  GlassStatus,
  GlassTag,
  GlassToast,
} from '../../../components/glass';
import { EDITOR_COLLECTION, NEW_GAME_COLLECTION } from './canvas-catalogue';
import { ASSETS_COLLECTION } from './collections/assets';
import { ChoiceDemo, OptionDemo, PictureChoiceDemo } from './collections/ButtonDemos';
import { CARDS_COLLECTION } from './collections/cards';
import { CHAT_COLLECTION } from './collections/chat';
import { FORMS_COLLECTION } from './collections/forms';
import { MODALS_COLLECTION } from './collections/modals';
import { NAVIGATION_COLLECTION } from './collections/navigation';
import { lib, Row, type Collection } from './collections/shared';

export type { Collection, Entry, Status } from './collections/shared';

const mineral = <img src="/resources/minerals.svg" alt="" width={16} height={16} />;
const gas = <img src="/resources/gas.svg" alt="" width={16} height={16} />;

// These two collections contain specimens covered by the UI lint baseline for this file.
const BUTTONS_COLLECTION: Collection = {
  id: 'buttons',
  title: 'Buttons',
  rule: 'Use GlassButton for pills and GlassOrb for circles. Icon-only actions need an accessible label. Use one primary role colour and the light pill for the passkey option.',
  entries: [
    {
      id: 'glass-button',
      name: 'GlassButton',
      status: 'preferred',
      rule: 'A pill can show words or an icon with an accessible label. Use role colour on the main action, light for the passkey option, and glass otherwise. Use rim="tone" for the tone’s border and elevation, or labelStyle="body" for a body-text label. The compact-orb shape turns an icon pill round in short landscape. A toggle takes pressed (on is solid).',
      importLine: lib('GlassButton'),
      exports: ['GlassButton'],
      material: 'glass',
      demo: () => (
        <>
          <Row>
            <GlassButton>Edit</GlassButton>
            <GlassButton labelStyle="body">Mark opened</GlassButton>
            <GlassButton tone="go" rim="tone">
              Play
            </GlassButton>
            <GlassButton tone="create">Create</GlassButton>
            <GlassButton tone="danger">Delete</GlassButton>
          </Row>
          <Row>
            <GlassButton size="sm">Small</GlassButton>
            <GlassButton size="lg">Large</GlassButton>
            <GlassButton size="sheet">Sheet</GlassButton>
            <GlassButton disabled>Disabled</GlassButton>
          </Row>
          <Row>
            <GlassButton tone="glassy" accent="info">
              Glassy
            </GlassButton>
            <GlassButton tone="ghost" rim="tone">
              Ghost
            </GlassButton>
            <GlassButton tone="light">Use a passkey</GlassButton>
            <GlassButton shape="card">Card</GlassButton>
            <GlassButton tone="info" shape="compact-orb" aria-label="Next">
              <Icon name="arrowRight" />
            </GlassButton>
          </Row>
          <Row>
            <GlassButton size="sm" pressed>
              On
            </GlassButton>
            <GlassButton size="sm" pressed={false}>
              Off
            </GlassButton>
          </Row>
        </>
      ),
    },
    {
      id: 'glass-orb',
      name: 'GlassOrb',
      status: 'preferred',
      rule: 'Every icon-only circle (back, close, menu, mic). Needs aria-label; the icon is centred by construction. A toggle takes pressed (on is solid).',
      importLine: lib('GlassOrb'),
      exports: ['GlassOrb'],
      material: 'glass',
      demo: () => (
        <Row>
          <GlassOrb aria-label="Back" size="sm">
            <Icon name="arrowLeft" />
          </GlassOrb>
          <GlassOrb aria-label="Menu">
            <Icon name="menu" />
          </GlassOrb>
          <GlassOrb aria-label="Talk" size="lg" tone="live">
            <Icon name="mic" />
          </GlassOrb>
          <GlassOrb aria-label="Add" size="fab" tone="create">
            <Icon name="plus" />
          </GlassOrb>
          <GlassOrb aria-label="Reviews" badge={3}>
            <Icon name="reviews" />
          </GlassOrb>
          <GlassOrb aria-label="Filters open" tone="info">
            <Icon name="search" />
          </GlassOrb>
          <GlassOrb aria-label="Lighting" pressed>
            <Icon name="sun" />
          </GlassOrb>
        </Row>
      ),
    },
    {
      id: 'edit-icon',
      name: 'Edit pencil',
      status: 'preferred',
      rule: 'Use <Icon name="edit" /> for the pencil. Label icon-only Edit actions with aria-label="Edit".',
      importLine: "import { Icon } from '../components/Icon';",
      exports: [],
      material: 'glass',
      demo: () => (
        <Row>
          <GlassOrb aria-label="Edit">
            <Icon name="edit" />
          </GlassOrb>
        </Row>
      ),
    },
    {
      id: 'glass-option',
      name: 'GlassOption',
      status: 'use',
      rule: 'A pick among a few named options with an icon. Use the device material for tall handheld choices.',
      importLine: lib('GlassOption'),
      exports: ['GlassOption'],
      material: 'glass',
      demo: () => (
        <div className="ui-demo-stack">
          <OptionDemo />
          <Row>
            <GlassOption label="Steam Deck" icon={<Icon name="versus" />} accent="go" material="device" />
            <GlassOption
              label="Other handhelds"
              icon={<Icon name="versus" />}
              accent="go"
              material="device"
              aria-disabled="true"
              badge={<GlassStatus tone="wait">Soon</GlassStatus>}
            />
          </Row>
        </div>
      ),
    },
    {
      id: 'glass-choice',
      name: 'GlassChoice',
      status: 'use',
      rule: 'A pick among pictures, lettered A/B/C (review and mock picks).',
      importLine: lib('GlassChoice'),
      exports: ['GlassChoice'],
      material: 'glass',
      demo: () => <ChoiceDemo />,
    },
    {
      id: 'glass-picture-choice',
      name: 'GlassPictureChoice',
      status: 'use',
      rule: 'A pick among options shown as a picture over its label (Command options); pressed when answered.',
      importLine: lib('GlassPictureChoice'),
      exports: ['GlassPictureChoice'],
      material: 'glass',
      demo: () => <PictureChoiceDemo />,
    },
    {
      id: 'legacy-glass-control',
      name: '.glass-control (components/glass-controls.css)',
      status: 'deprecated',
      rule: 'Older circle and capsule controls of the studio menu. New work uses GlassOrb; both read the same rim token.',
      importLine: "import '../components/glass-controls.css';",
      exports: [],
      material: 'glass',
    },
    {
      id: 'raw-button',
      name: '<button> with screen CSS',
      status: 'deprecated',
      rule: 'Never style a raw button in a screen stylesheet; use GlassButton, GlassOrb or GlassMenuItem.',
      importLine: '–',
      exports: [],
      material: 'glass',
    },
  ],
};

const PROGRESS_COLLECTION: Collection = {
  id: 'progress',
  title: 'Progress and status',
  rule: 'Progress is a GlassProgress bar with a human label; a state word is a GlassStatus; a label is a GlassTag.',
  entries: [
    {
      id: 'glass-progress',
      name: 'GlassProgress',
      status: 'preferred',
      rule: 'Every progress bar. Never a hand-made div bar.',
      importLine: lib('GlassProgress'),
      exports: ['GlassProgress'],
      material: 'glass',
      demo: () => (
        <div className="ui-demo-stack">
          <GlassProgress label="Building" value={62} />
          <GlassProgress label="Done" value={100} tone="done" />
          <GlassProgress label="Needs you" value={35} tone="you" />
        </div>
      ),
    },
    {
      id: 'glass-status',
      name: 'GlassStatus',
      status: 'preferred',
      rule: 'One state word on a row, or an emblem next to a completion heading.',
      importLine: lib('GlassStatus'),
      exports: ['GlassStatus'],
      material: 'glass',
      demo: () => (
        <Row>
          <GlassStatus tone="work">Working</GlassStatus>
          <GlassStatus tone="you">Needs you</GlassStatus>
          <GlassStatus tone="done">Done</GlassStatus>
          <GlassStatus tone="fail">Failed</GlassStatus>
          <GlassStatus tone="wait">Waiting</GlassStatus>
          <GlassStatus tone="done" emblem aria-label="Completed">
            <Icon name="check" />
          </GlassStatus>
        </Row>
      ),
    },
    {
      id: 'glass-tag',
      name: 'GlassTag',
      status: 'preferred',
      rule: 'A short label or chip (genre, New).',
      importLine: lib('GlassTag'),
      exports: ['GlassTag'],
      material: 'glass',
      demo: () => (
        <Row>
          <GlassTag>Roguelike</GlassTag>
          <GlassTag>Co-op</GlassTag>
        </Row>
      ),
    },
    {
      id: 'glass-activity-row',
      name: 'GlassActivityRow',
      status: 'use',
      rule: 'A job in a list, with its state and progress.',
      importLine: lib('GlassActivityRow'),
      exports: ['GlassActivityRow'],
      material: 'glass',
      demo: () => (
        <GlassActivityRow title="Spike traps" detail="About 4 min" progress={40} state="work" status="Working" />
      ),
    },
    {
      id: 'glass-toast',
      name: 'GlassToast',
      status: 'preferred',
      rule: 'A passing notice. A playable build includes a green Play orb.',
      importLine: lib('GlassToast'),
      exports: ['GlassToast'],
      material: 'glass',
      demo: () => (
        <Row>
          <GlassToast
            icon={<Icon name="toastReady" />}
            action={
              <GlassOrb tone="go" aria-label="Play Forest road">
                <Icon name="toastPlay" />
              </GlassOrb>
            }
          >
            Forest road is ready to try
          </GlassToast>
        </Row>
      ),
    },
    {
      id: 'glass-resources',
      name: 'GlassResourceChip + GlassResourceMeter',
      status: 'use',
      rule: 'Minerals and Gas only.',
      importLine: lib('GlassResourceChip', 'GlassResourceMeter'),
      exports: ['GlassResourceChip', 'GlassResourceMeter'],
      material: 'glass',
      demo: () => (
        <div className="ui-demo-stack">
          <GlassResourceChip minerals={72} gas={8} mineralIcon={mineral} gasIcon={gas} />
          <GlassResourceMeter resource="minerals" value={72} icon={mineral} detail="Resets Monday" />
        </div>
      ),
    },
    {
      id: 'legacy-pill',
      name: 'Pill (components/Pill)',
      status: 'deprecated',
      rule: 'Use GlassTag.',
      importLine: "import { Pill } from '../components/Pill';",
      exports: [],
      material: 'glass',
      demo: () => <Pill>Old pill</Pill>,
    },
  ],
};

/*
 * The UI library catalogue (core #2422): every shared component, grouped into collections Kevin and agents can link
 * to (/admin/ui#<collection>). Order is opinion: the preferred component of a collection comes first. A new export of
 * components/glass must be listed in its collection (UiLibrary.test.tsx fails otherwise).
 */
export const COLLECTIONS: Collection[] = [
  BUTTONS_COLLECTION,
  CARDS_COLLECTION,
  MODALS_COLLECTION,
  FORMS_COLLECTION,
  PROGRESS_COLLECTION,
  NAVIGATION_COLLECTION,
  CHAT_COLLECTION,
  ASSETS_COLLECTION,
  NEW_GAME_COLLECTION,
  EDITOR_COLLECTION,
];
