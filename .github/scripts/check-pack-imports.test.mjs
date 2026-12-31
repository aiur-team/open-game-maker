import assert from 'node:assert/strict';
import { test } from 'node:test';

import { packImports } from './check-pack-imports.mjs';

test('finds every way core could need an adapter', () => {
  for (const line of [
    `import { grid } from '@gm/pack-example';`,
    `import {\n  grid,\n} from "@gm/pack-example/scene";`,
    `import '@gm/pack-example';`,
    `export * from '../../pack-adapters/example/src/index.js';`,
    `const pack = await import('@gm/pack-example');`,
    'const pack = await import(`@gm/pack-example`);',
    `const pack = require('@gm/pack-example');`,
    `vi.mock('@gm/pack-example', () => ({}));`,
    `const real = await vi.importActual<typeof Pack>('@gm/pack-example');`,
    `await import(/* @vite-ignore */ '@gm/pack-example');`,
    `const at = import.meta.resolve('@gm/pack-example');`,
  ])
    assert.equal(packImports('packages/tool/src/a.ts', line).length, 1, line);
  assert.deepEqual(packImports('apps/web/package.json', '{"devDependencies":{"@gm/pack-example":"workspace:*"}}'), [
    '@gm/pack-example',
  ]);
  for (const manifest of [
    '{"scripts":{"pretest":"pnpm --filter @gm/pack-example build"}}',
    '{"dependencies":{"example":"workspace:@gm/pack-example@*"}}',
  ])
    assert.deepEqual(packImports('apps/web/package.json', manifest), ['@gm/pack-example']);
  assert.equal(packImports('apps/web/tsconfig.json', '{"references":[{"path":"../pack-adapters/example"}]}').length, 1);
});

test('lets core speak about adapters: a pin, a name built from the game, a folder listing', () => {
  for (const line of [
    `const pin = { '@gm/pack-example': '1.2.3' };`,
    'const name = `@gm/pack-${set}`;',
    `const NAME = '@gm/pack-example';`,
    `const dir = 'packages/pack-adapters/example/package.json';`,
    `const dir = path.resolve('packages/pack-adapters/example');`,
    `import { grid } from '@gm/sdk/iso';`,
  ])
    assert.deepEqual(packImports('packages/tool/src/a.ts', line), [], line);
});
