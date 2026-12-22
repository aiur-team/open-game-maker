import { describe, expect, it } from 'vitest';

import type { ControlDecl, DesignDoc, EditorCommand, GameManifest } from '@ogm/contracts';

import { fold } from '../src/fold.js';
import { reapply } from '../src/reapply.js';
import { reduce } from '../src/reduce.js';
import { ids, transaction } from './helpers.js';

const night = { id: 't1:music/night@1' };
const dawn = { id: 't1:music/dawn@1' };

const slot = (id: string, list: boolean): ControlDecl => ({
  id,
  label: id,
  scope: 'global',
  path: `/globals/${id}`,
  widget: { kind: 'asset', assetKind: 'music', ...(list ? { list } : {}) },
  default: list ? [night] : night,
});
const manifest = {
  controls: [slot('music.floors', true), slot('music.menus', false)],
  overrides: { aliases: {}, retired: [], migrate: [] },
} as unknown as GameManifest;

const shipped: DesignDoc = {
  schemaVersion: 1,
  globals: { 'music.floors': [night], 'music.menus': night },
  entities: {},
};
const set = (control: string, value: unknown): EditorCommand => ({ op: 'set', control, targets: 'global', value });

function log(...commands: EditorCommand[]) {
  return reduce({
    gameId: ids.game,
    branchId: ids.branch,
    buildId: ids.build,
    baseDoc: shipped,
    txs: commands.map((command, index) => transaction(index + 1, [command], [])),
  });
}

describe('music slots in the design log', () => {
  it('ships a pool of tracks, an emptied pool and a silenced slot as they were set', () => {
    const picked = log(set('music.floors', [night, dawn]), set('music.menus', null));
    expect(fold(shipped, picked).doc.globals).toEqual({ 'music.floors': [night, dawn], 'music.menus': null });
    expect(fold(shipped, log(set('music.floors', []))).doc.globals).toEqual({
      'music.floors': [],
      'music.menus': night,
    });
  });

  it('puts the shipped tracks back when a pool and a silenced slot are reset', () => {
    const undone = log(
      set('music.floors', []),
      set('music.menus', null),
      { op: 'reset', control: 'music.floors', targets: 'global' },
      { op: 'reset', control: 'music.menus', targets: 'global' },
    );
    expect(fold(shipped, undone).doc).toEqual(shipped);
  });

  it('carries them into the next build', () => {
    const result = reapply({
      from: { buildId: ids.build, baseDoc: shipped, manifest },
      to: { buildId: 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ', baseDoc: shipped, manifest },
      workingSet: log(set('music.floors', [dawn]), set('music.menus', null)),
      targetControls: [],
    });
    expect(result.report.carried).toEqual(['music.floors@global', 'music.menus@global']);
  });
});
