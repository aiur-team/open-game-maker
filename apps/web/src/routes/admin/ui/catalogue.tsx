import { Icon } from '../../../components/Icon';
import { Pill } from '../../../components/Pill';
import {
  GlassActivityRow,
  GlassOrb,
  GlassProgress,
  GlassResourceChip,
  GlassResourceMeter,
  GlassSelectionDots,
  GlassStatus,
  GlassTag,
  GlassToast,
} from '../../../components/glass';
import { BUTTONS_COLLECTION } from './buttons-catalogue';
import { EDITOR_COLLECTION, NEW_GAME_COLLECTION, TIMELINE_SPAN_ENTRY } from './canvas-catalogue';
import { ASSETS_COLLECTION } from './collections/assets';
import { CARDS_COLLECTION } from './collections/cards';
import { CHAT_COLLECTION } from './collections/chat';
import { FORMS_COLLECTION } from './collections/forms';
import { MODALS_COLLECTION } from './collections/modals';
import { NAVIGATION_COLLECTION } from './collections/navigation';
import { lib, Row, type Collection } from './collections/shared';

export type { Collection, Entry, Status } from './collections/shared';

const mineral = <img src="/resources/minerals.svg" alt="" width={16} height={16} />;
const gas = <img src="/resources/gas.svg" alt="" width={16} height={16} />;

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
          <GlassProgress label="Table progress" value={62} size="lg" />
          <GlassProgress label="Done" value={100} tone="done" />
          <GlassProgress label="Needs you" value={35} tone="you" />
        </div>
      ),
    },
    TIMELINE_SPAN_ENTRY,
    {
      id: 'glass-selection-dots',
      name: 'GlassSelectionDots',
      status: 'use',
      rule: 'Show how many choices are selected out of a fixed limit.',
      importLine: lib('GlassSelectionDots'),
      exports: ['GlassSelectionDots'],
      material: 'glass',
      demo: () => <GlassSelectionDots count={2} max={3} />,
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
          <GlassTag tone="danger">2 errors</GlassTag>
          <GlassTag size="sm">3</GlassTag>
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
