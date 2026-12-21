import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';

import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { toJSONSchema } from 'zod';

import {
  assetProvenanceReceiptSchema,
  assetProvenanceRecordSchema,
  canonicalJson,
  provenanceSchemas,
  type AssetProvenanceReceipt,
} from '../src/asset-provenance.js';
import { AssetsLockSchema } from '../src/assets.js';
import { loadJson } from './helpers.js';

const packageRoot = new URL('../', import.meta.url);
const fixtures = (name: string) =>
  readdirSync(new URL(`fixtures/asset-provenance/${name}/`, packageRoot))
    .filter((file) => file.endsWith('.json'))
    .map((file) => `fixtures/asset-provenance/${name}/${file}`);
const token = () => loadJson<AssetProvenanceReceipt>('fixtures/asset-provenance/receipt/original-token.json');

describe('asset-provenance contract family', () => {
  it.each(Object.entries(provenanceSchemas))('%s fixtures parse and match the emitted JSON Schema', (stem, schema) => {
    const emitted = JSON.parse(readFileSync(new URL(`schemas/${stem}.json`, packageRoot), 'utf8')) as object;
    expect(emitted).toEqual({
      ...toJSONSchema(schema, { target: 'draft-2020-12' }),
      $id: `https://open-game-maker-2000.local/schemas/${stem}.json`,
    });
    const ajv = new Ajv2020.default({ allErrors: true, strict: true, strictRequired: false, allowUnionTypes: true });
    addFormats.default(ajv);
    const validate = ajv.compile(emitted);
    const files = fixtures(stem.split('.')[1]!);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const result = schema.safeParse(loadJson(file));
      expect(result.success, `${file}: ${result.error?.message}`).toBe(true);
      expect(validate(loadJson(file)), `${file}: ${JSON.stringify(validate.errors)}`).toBe(true);
    }
  });

  // Raw prompts stay with the producer: committed receipts can only point at them.
  it('refuses a raw prompt, a private path and a non-normalized path', () => {
    const receipt = token();
    expect(assetProvenanceReceiptSchema.safeParse({ ...receipt, prompt_text: 'a gold coin' }).success).toBe(false);
    expect(
      assetProvenanceReceiptSchema.safeParse({ ...receipt, prompt: { status: 'recorded', text: 'a gold coin' } })
        .success,
    ).toBe(false);
    expect(
      assetProvenanceReceiptSchema.safeParse({ ...receipt, prompt: { status: 'recorded', ref: '/home/x/prompt.txt' } })
        .success,
    ).toBe(false);
    for (const path of ['../token.png', '/abs/token.png', 'art//token.png', '.gm/token.png', 'art\\token.png']) {
      expect(assetProvenanceReceiptSchema.safeParse({ ...receipt, output: { ...receipt.output, path } }).success).toBe(
        false,
      );
    }
    const member = { role: 'contributing', id: 't1:pack/a@1', pin: receipt.output.sha256, member: 'a/../b.png' };
    expect(assetProvenanceReceiptSchema.safeParse({ ...receipt, inputs: [member] }).success).toBe(false);
  });

  it('binds a blob identity to the output sha256', () => {
    const receipt = token();
    const output = { kind: 'ui', blob: `sha256:${'0'.repeat(64)}`, sha256: receipt.output.sha256 };
    expect(assetProvenanceReceiptSchema.safeParse({ ...receipt, output }).success).toBe(false);
    expect(
      assetProvenanceReceiptSchema.safeParse({ ...receipt, output: { kind: 'ui', sha256: 'a'.repeat(64) } }).success,
    ).toBe(false);
  });

  // A grant binds to the record digest, so equal receipts must hash equally however their keys were ordered.
  it('digests a receipt independently of key order', () => {
    const receipt = token();
    const reordered = Object.fromEntries(Object.entries(receipt).reverse());
    const digest = (value: unknown) => createHash('sha256').update(canonicalJson(value)).digest('hex');
    expect(digest(reordered)).toBe(digest(receipt));
    const record = assetProvenanceRecordSchema.parse(loadJson('fixtures/asset-provenance/record/original-token.json'));
    expect(record.digest).toBe(digest(receipt));
    expect(digest({ ...receipt, ai_generated: false })).not.toBe(digest(receipt));
  });

  it('keeps older locks readable and accepts a lock entry carrying a record', () => {
    const lock = loadJson<{ assets: Array<Record<string, unknown>> }>('fixtures/assets-lock.v1.json');
    expect(AssetsLockSchema.safeParse(lock).success).toBe(true);
    const record = loadJson('fixtures/asset-provenance/record/original-token.json');
    const withRecord = {
      ...lock,
      assets: lock.assets.map((entry, index) => (index === 0 ? { ...entry, provenance: record } : entry)),
    };
    expect(AssetsLockSchema.safeParse(withRecord).success).toBe(true);
    const broken = {
      ...lock,
      assets: lock.assets.map((entry, index) => (index === 0 ? { ...entry, provenance: { digest: 'x' } } : entry)),
    };
    expect(AssetsLockSchema.safeParse(broken).success).toBe(false);
  });
});
