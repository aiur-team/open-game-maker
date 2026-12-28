import { appendFile } from 'node:fs/promises';

import { loadEnv } from '@ogm/config';

import type { AppDeps } from '../app/types.js';

/** Adds one line for the operator to the attention file, when this host names one. */
export async function noteAttention(deps: Pick<AppDeps, 'log'>, text: string): Promise<void> {
  const { OGM_ASSET_CDN_ATTENTION: attention } = loadEnv('api', {
    OGM_ASSET_CDN_ATTENTION: { kind: 'path', required: false },
  });
  if (!attention) return;
  const line = `- ${new Date().toISOString().slice(11, 16)}Z HS_ATTENTION ${text}\n`;
  await appendFile(attention, line, { mode: 0o600 }).catch((failure: unknown) =>
    deps.log({ event: 'cdn_attention_failed', reason: (failure as Error).message }),
  );
}
