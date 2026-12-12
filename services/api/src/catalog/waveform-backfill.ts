import { loadEnv } from '@ogm/config';
import { catalogCache } from './cache.js';
import { backfillWaveforms } from './waveform-backfill-core.js';
import { waveformCache } from './waveforms.js';

const { OGM_ASSETS_ROOT: root } = loadEnv('api', { OGM_ASSETS_ROOT: { kind: 'path', required: true } });
const catalog = await catalogCache(root)();
if (!catalog) throw new Error('Catalogue is unavailable');
const result = await backfillWaveforms(catalog, waveformCache(root), waveformCache(root));
console.log(
  `Waveforms saved: ${result.completed}; flat fallbacks: ${result.flat}; unavailable/non-audio: ${result.skipped}; deferred: ${result.deferred}`,
);
if (result.deferred) process.exitCode = 1;
