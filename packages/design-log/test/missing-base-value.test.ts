import { expect, it } from 'vitest';

import type { ControlDecl, GameManifest } from '@ogm/contracts';

import { reapply } from '../src/reapply.js';
import { reduce } from '../src/reduce.js';
import { baseDoc, ids, transaction } from './helpers.js';

const control = {
  id: 'tuning.startfloor',
  label: 'Start floor',
  scope: 'global',
  path: '/globals/tuning.startfloor',
  widget: { kind: 'count', min: 0, max: 100, semantics: 'param' },
  default: 0,
} as ControlDecl;

const edited = () =>
  reduce({
    gameId: ids.game,
    branchId: ids.branch,
    buildId: ids.build,
    baseDoc: baseDoc(),
    txs: [transaction(1, [{ op: 'set', control: control.id, targets: 'global', value: 2 }], [])],
  });

it('records null when the build design holds no value for the control', () => {
  expect(edited().entries['tuning.startfloor@global']?.baseValueAtEdit).toBeNull();
});

it('carries an edit when neither build holds a value for the control', () => {
  const manifest = {
    controls: [control],
    overrides: { aliases: {}, retired: [], migrate: [] },
  } as unknown as GameManifest;
  const result = reapply({
    from: { buildId: ids.build, baseDoc: baseDoc(), manifest },
    to: { buildId: 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ', baseDoc: baseDoc(), manifest },
    workingSet: edited(),
    targetControls: [],
  });
  expect(result.report).toMatchObject({ carried: ['tuning.startfloor@global'], conflicts: [] });
  expect(result.rebased.entries['tuning.startfloor@global']?.baseValueAtEdit).toBeNull();
});
