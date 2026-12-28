import { describe, expect, it } from 'vitest';

import { prepareInstanceTemplate, readInstanceCorePin } from '../src/ops/instance-template.js';

const sha = '1234567890abcdef1234567890abcdef12345678';
const short = sha.slice(0, 12);
const archive = {
  version: `0.0.0-core.${short}`,
  integrity: `sha512-${Buffer.alloc(64).toString('base64')}`,
  bytes: 1,
};
const sdkPin = { ...archive, file: `vendor/core/${short}/gm-sdk.tgz` };
const contractsPin = { ...archive, file: `vendor/core/${short}/ogm-contracts.tgz` };

function corePin(packages: Record<string, unknown> = { '@gm/sdk': sdkPin, '@ogm/contracts': contractsPin }): string {
  return JSON.stringify({ v: 1, core: { sha, packages } });
}

describe('prepareInstanceTemplate', () => {
  it('pins core links without touching other dependencies or project references', () => {
    const files = [
      {
        path: 'package.json',
        content: JSON.stringify({
          name: '@gm/template-game-2d',
          dependencies: { '@gm/sdk': 'workspace:*', phaser: '4.2.1' },
          devDependencies: { '@ogm/contracts': 'workspace:*' },
        }),
      },
      {
        path: 'tsconfig.json',
        content: JSON.stringify({
          extends: '../../tsconfig.base.json',
          references: [{ path: '../../packages/sdk' }, { path: '../../packages/iframe-bridge' }, { path: './other' }],
        }),
      },
      { path: 'README.md', content: '# Test game' },
    ];
    const prepared = prepareInstanceTemplate(files, 'test-game', readInstanceCorePin(corePin()));

    expect(JSON.parse(prepared[0]!.content)).toEqual({
      name: '@game/test-game',
      dependencies: { '@gm/sdk': `file:../../${sdkPin.file}`, phaser: '4.2.1' },
      devDependencies: { '@ogm/contracts': `file:../../${contractsPin.file}` },
    });
    expect(JSON.parse(prepared[1]!.content)).toEqual({
      extends: '../../tsconfig.base.json',
      references: [{ path: './other' }],
    });
    expect(prepared[2]).toEqual(files[2]);
    expect(files[0]!.content).toContain('workspace:*');
  });

  it('reads a pin of an all-digit commit id that starts with 0', () => {
    const id = '004297766747';
    const pin = (name: string) => ({
      ...archive,
      version: `0.0.0-core.g${id}`,
      file: `vendor/core/${id}/${name}.tgz`,
    });
    const text = JSON.stringify({
      v: 1,
      core: { sha: id.padEnd(40, 'a'), packages: { '@gm/sdk': pin('gm-sdk'), '@ogm/contracts': pin('ogm-contracts') } },
    });
    expect(readInstanceCorePin(text).packages['@gm/sdk']?.version).toBe(`0.0.0-core.g${id}`);
  });

  it('removes the references property when every reference targets core source', () => {
    const files = [
      {
        path: 'tsconfig.json',
        content: JSON.stringify({ references: [{ path: '../../packages/contracts' }, { path: '../../packages/sdk' }] }),
      },
    ];
    expect(JSON.parse(prepareInstanceTemplate(files, 'test-game', readInstanceCorePin(corePin()))[0]!.content)).toEqual(
      {},
    );
  });

  it.each([
    ['invalid JSON', 'not json'],
    ['invalid commit', JSON.stringify({ v: 1, core: { sha: 'latest', packages: {} } })],
    ['missing SDK', corePin({ '@ogm/contracts': contractsPin })],
    ['cross-version archive', corePin({ '@gm/sdk': { ...sdkPin, file: 'vendor/core/abcdef123456/gm-sdk.tgz' } })],
    ['escaping archive', corePin({ '@gm/sdk': { ...sdkPin, file: `vendor/core/${short}/../gm-sdk.tgz` } })],
    ['mismatched version', corePin({ '@gm/sdk': { ...sdkPin, version: '0.0.0' } })],
    ['invalid integrity', corePin({ '@gm/sdk': { ...sdkPin, integrity: 'sha512-invalid' } })],
    ['invalid size', corePin({ '@gm/sdk': { ...sdkPin, bytes: 0 } })],
    ['oversize archive', corePin({ '@gm/sdk': { ...sdkPin, bytes: 101 * 1024 * 1024 } })],
  ])('refuses a core pin with %s', (_reason, pin) => {
    const files = [{ path: 'package.json', content: JSON.stringify({ dependencies: { '@gm/sdk': 'workspace:*' } }) }];
    expect(() => prepareInstanceTemplate(files, 'test-game', readInstanceCorePin(pin))).toThrow();
  });

  it('refuses a workspace dependency absent from the instance core pin', () => {
    const files = [
      { path: 'package.json', content: JSON.stringify({ optionalDependencies: { '@game/shared': 'workspace:*' } }) },
    ];
    expect(() => prepareInstanceTemplate(files, 'test-game', readInstanceCorePin(corePin()))).toThrow(
      'does not provide @game/shared',
    );
  });
});
