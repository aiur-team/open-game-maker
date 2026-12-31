import { Icon } from '../../../../components/Icon';
import {
  GlassActivityRow,
  GlassLoadingRows,
  GlassMenuProgressOrb,
  GlassOrb,
  GlassCostBar,
  GlassProgress,
  GlassResourceChip,
  GlassResourceMeter,
  GlassSelectionDots,
  GlassSpinner,
  GlassStatus,
  GlassTag,
  GlassToast,
} from '../../../../components/glass';
import { TIMELINE_SPAN_ENTRY } from '../canvas-catalogue';
import { lib, Row, type Collection } from './shared';

const mineral = <img src="/resources/minerals.svg" alt="" width={16} height={16} />;
const gas = <img src="/resources/gas.svg" alt="" width={16} height={16} />;

export const PROGRESS_COLLECTION: Collection = {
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
          <GlassProgress label="Waiting" value={0} tone="waiting" />
          <GlassProgress label="Needs you" value={35} tone="you" />
          <GlassProgress label="Minerals and Gas" value={40} tone="combined" />
        </div>
      ),
    },
    TIMELINE_SPAN_ENTRY,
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
      id: 'glass-spinner',
      name: 'GlassSpinner',
      status: 'preferred',
      rule: 'A picture or video is loading and its length is unknown; the picture stays in place under it.',
      importLine: lib('GlassSpinner'),
      exports: ['GlassSpinner'],
      material: 'flat',
      demo: () => <GlassSpinner label="Loading" />,
    },
    {
      id: 'glass-cost-bar',
      name: 'GlassCostBar',
      status: 'use',
      rule: 'Spent, forecast and limit in one bar. The line marks the limit once the forecast passes it.',
      importLine: lib('GlassCostBar'),
      exports: ['GlassCostBar'],
      material: 'glass',
      demo: () => (
        <div className="ui-demo-stack">
          <GlassCostBar label="$18.40 spent, $27 forecast, $40 limit" spent={18.4} forecast={27} limit={40} />
          <GlassCostBar
            label="$34.60 spent, $51 forecast, $40 limit"
            spent={34.6}
            forecast={51}
            limit={40}
            tone="near"
          />
          <GlassCostBar
            label="$27.40 spent, $46 forecast, $25 limit"
            spent={27.4}
            forecast={46}
            limit={25}
            tone="over"
          />
          <GlassCostBar label="$7.10 spent, stopped" spent={7.1} forecast={7.1} limit={25} tone="off" />
          <GlassCostBar label="No reading" spent={null} forecast={0} limit={30} />
        </div>
      ),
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
      rule: 'Minerals and Gas only. The chip shows the two as one figure.',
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
  ],
};
