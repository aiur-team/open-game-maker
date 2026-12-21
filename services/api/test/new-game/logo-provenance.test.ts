import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { assetProvenanceReceiptSchema } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { readLogoOptions } from '../../src/new-game/logo-broker.js';
import { logoProvenance } from '../../src/new-game/logo-provenance.js';
import { brokerReceipt, logoFile, sha } from './provenance-fixtures.js';

describe('New Game image provenance', () => {
  it('links the re-encoded option to the generated candidate and keeps its references and AI flag', () => {
    const generated = Buffer.from('generated logo');
    const stored = Buffer.from('re-encoded logo');
    const candidate = brokerReceipt(generated);
    const { receipt, candidate: kept } = logoProvenance(
      { 'logo-0.png': candidate },
      'logo-0.png',
      generated,
      stored,
      false,
    );
    expect(kept).toEqual(candidate);
    expect(assetProvenanceReceiptSchema.parse(receipt)).toEqual({
      ...candidate,
      kind: 'derivative',
      producer: { type: 'tool', name: 'ogm-api new-game image' },
      output: { kind: 'ui', blob: `sha256:${sha(stored)}`, sha256: sha(stored) },
    });
    expect(receipt.output.sha256).not.toBe(kept?.output.sha256);
  });

  it.each([
    ['no broker receipt', {}],
    ['a receipt for different bytes', { 'logo-0.png': brokerReceipt(Buffer.from('another image')) }],
    ['another option receipt', { 'logo-1.png': brokerReceipt(Buffer.from('generated logo')) }],
    [
      'a receipt that names a local path',
      {
        'logo-0.png': {
          ...brokerReceipt(Buffer.from('generated logo')),
          prompt: { status: 'recorded', ref: '/home/x' },
        },
      },
    ],
  ])('leaves an option with %s AI-generated but unresolved', (_, receipts) => {
    const stored = Buffer.from('re-encoded logo');
    const { receipt, candidate } = logoProvenance(receipts, 'logo-0.png', Buffer.from('generated logo'), stored, true);
    expect(candidate).toBeNull();
    expect(receipt).toMatchObject({
      ai_generated: true,
      lineage: 'unresolved',
      inputs: [],
      prompt: { status: 'unavailable' },
      output: { kind: 'texture', sha256: sha(stored) },
    });
    expect(receipt).not.toHaveProperty('model');
  });
});

it('reads each published option with the broker receipt that names its file', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'ogm-logo-provenance-'));
  try {
    const output = join(workspace, '.gm-mock', 'new-game-logos');
    await Promise.all([
      mkdir(join(workspace, '.gm-mock', 'done'), { recursive: true }),
      mkdir(output, { recursive: true }),
    ]);
    const generated = await logoFile();
    await writeFile(join(output, 'logo-0.png'), generated);
    const pending = await readLogoOptions(workspace, 'logo');
    expect(pending.state === 'pending' && pending.provenance[0]?.receipt.lineage).toBe('unresolved');
    await writeFile(
      join(workspace, '.gm-mock', 'done', 'logo.json'),
      JSON.stringify({
        ok: true,
        model: 'codex-cli',
        cost_usd: 0,
        receipts: { 'logo-0.png': brokerReceipt(generated) },
      }),
    );
    const ready = await readLogoOptions(workspace, 'logo');
    if (ready.state !== 'ready') throw new Error(`expected ready, got ${ready.state}`);
    const [image] = ready.images;
    const [provenance] = ready.provenance;
    expect(provenance?.candidate?.output.sha256).toBe(sha(await readFile(join(output, 'logo-0.png'))));
    expect(provenance?.receipt).toMatchObject({ lineage: 'complete', output: { sha256: sha(image!) } });
    expect(sha(image!)).not.toBe(sha(generated));
    expect(JSON.stringify(ready.provenance)).not.toContain(workspace);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
