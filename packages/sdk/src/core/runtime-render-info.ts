import type { GmTestHooks } from '@ogm/contracts';
import type { NetDiagnostics } from '../net/index.js';

import type { NetDiagnostics } from '../net/index.js';

export const zeroRenderInfo = (): ReturnType<GmTestHooks['renderInfo']> => ({
  calls: 0,
  triangles: 0,
  frameMs: 0,
  textureBytes: 0,
  backend: 'headless',
});

export function zeroNetDiagnostics(): NetDiagnostics {
  return {
    mode: 'host',
    epoch: '',
    tick: 0,
    lateStartTicks: 0,
    inputDelayTicks: 0,
    inputGaps: 0,
    lateInputs: 0,
    localResponseMs: 0,
    remoteUpdateMs: 0,
    clockOffsetMs: 0,
    clockResyncs: 0,
    desyncs: 0,
    recoveries: 0,
    hardResyncs: 0,
    desynced: false,
    dropped: 0,
    eventGaps: 0,
    outOfOrderSnapshots: 0,
    stalls: 0,
    oversized: 0,
    eventDelayMs: 0,
    eventDelayP95Ms: 0,
    droppedBytes: 0,
  };
}
