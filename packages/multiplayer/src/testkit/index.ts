import type { MakeLab } from './lab.js';
import { MemoryRoom } from './memory-room.js';

export { type Check } from './check.js';
export { networkChecks, type RunningMatch } from './check-network.js';
export { oneLeadsChecks, type OneLeadsSubject } from './check-one-leads.js';
export { sessionChecks } from './check-session.js';
export { sharedStepsChecks, type SharedStepsSubject } from './check-shared-steps.js';
export { lanternPath, lanternPathManifest } from './games/lantern-path.js';
export { paperBoats, paperBoatsManifest, type PaperBoats } from './games/paper-boats.js';
export type * from './lab.js';
export { BAD_LINK, GOOD_LINK, type LinkQuality } from './network.js';
export { OneLeadsRunner } from './run-one-leads.js';
export { SharedStepsRunner } from './run-shared-steps.js';

/** A room and a network in memory. */
export const memoryLab: MakeLab = (manifest, options) => new MemoryRoom(manifest, options);
