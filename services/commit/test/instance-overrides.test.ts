import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { instanceCoreOverrides } from '../src/ops/instance-overrides.js';
import type { InstanceCorePin } from '../src/ops/instance-template.js';

const sha = '123456789abc'.padEnd(40, '0');
const version = `0.0.0-core.${sha.slice(0, 12)}`;
const file = `vendor/core/${sha.slice(0, 12)}/gm-sdk.tgz`;
const pin: InstanceCorePin = { sha, packages: { '@gm/sdk': { file, version, integrity: 'unused', bytes: 1 } } };
const workspace = `packages:\n  - 'games/*'\n`;
const lock = `lockfileVersion: '9.0'\nimporters:\n  .: {}\n`;

describe('new instance core overrides', () => {
  it('adds the set to both configuration files, preserving existing entries', () => {
    const existing = `overrides:\n  'zod@4.6.7': 4.6.7\n`;
    const next = instanceCoreOverrides(workspace + existing, lock + existing, pin);
    const overrides = { 'zod@4.6.7': '4.6.7', [`@gm/sdk@${version}`]: `file:${file}` };
    expect(parse(next.workspace)).toEqual({ ...parse(workspace), overrides });
    expect(parse(next.lock)).toEqual({ ...parse(lock), overrides });
    expect(instanceCoreOverrides(next.workspace, next.lock, pin)).toEqual(next);
  });

  it('adds the first set when the workspace was empty', () => {
    const next = instanceCoreOverrides(workspace, lock, pin);
    expect(parse(next.workspace).overrides).toEqual({ [`@gm/sdk@${version}`]: `file:${file}` });
    expect(parse(next.lock).overrides).toEqual(parse(next.workspace).overrides);
  });

  it('refuses divergent lock configuration or an override conflicting with the pin', () => {
    expect(() => instanceCoreOverrides(workspace + 'overrides:\n  a: b\n', lock, pin)).toThrow();
    const conflict = `overrides:\n  '@gm/sdk@${version}': wrong\n`;
    expect(() => instanceCoreOverrides(workspace + conflict, lock + conflict, pin)).toThrow();
  });
});
