import { createHash } from 'node:crypto';

import sharp from 'sharp';

/** Synthetic broker output for the New Game provenance tests (core #3218). */
export const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const pin = 'a'.repeat(64);

/** The broker's receipt (services/mock-broker/provenance.py) for a style-guided logo. */
export function brokerReceipt(generated: Buffer) {
  const digest = sha(generated);
  return {
    schema: 'ogm.asset-provenance/1',
    kind: 'generated',
    producer: { type: 'tool', name: 'mock-broker' },
    ai_generated: true,
    model: { provider: 'codex', name: 'test-model' },
    prompt: { status: 'recorded', ref: 'mock-report:logo' },
    output: { kind: 'ui', blob: `sha256:${digest}`, sha256: digest },
    inputs: [{ role: 'reference', id: 't1:kenney-mini-dungeon@1.0', member: 'icon.png', pin }],
    lineage: 'complete',
  };
}

export async function logoFile() {
  const art = await sharp({ create: { width: 64, height: 64, channels: 4, background: 'red' } })
    .png()
    .toBuffer();
  return sharp({ create: { width: 128, height: 128, channels: 4, background: '#00000000' } })
    .composite([{ input: art, left: 32, top: 32 }])
    .png()
    .toBuffer();
}
