import { vi } from 'vitest';
import { DesignDocSchema, type DesignDoc } from '@ogm/contracts/browser';
import { apply } from '@ogm/design-log/browser';
import type { DesignSnapshot, TransactionBody, TransactionPostResult } from './api';
import { createEditorSession } from './session';
import { createIntent } from './transactions';

export const entityId = 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ';
export const buildId = 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ';

export function doc(speed = 1): DesignDoc {
  return DesignDocSchema.parse({
    schemaVersion: 1,
    globals: {},
    entities: {
      [entityId]: {
        id: entityId,
        prefab: 'skeleton',
        level: 'crypt',
        origin: 'build',
        props: { 'enemy.speed': speed },
      },
    },
  });
}

export function snapshot(rev = 4, speed = 1): DesignSnapshot {
  return { rev, buildId, doc: doc(speed) };
}

export function intent(source = doc(), value = 4) {
  return createIntent(source, [{ op: 'set', control: 'enemy.speed', targets: [entityId], value }], 'Change speed');
}

export function assetChoice(source: DesignDoc, id = 't1:music/track@1.0') {
  return createIntent(
    source,
    [{ op: 'set', control: 'floor.music', targets: 'global', value: { id } }],
    'Change music',
  );
}

/** A session on a server that applies each change and answers with its undo, as the design API does. */
export function designServer(shipped: DesignDoc) {
  let saved = shipped;
  let rev = 4;
  const overrides = new Map<string, unknown>();
  const postTransaction = vi.fn(async (body: TransactionBody): Promise<TransactionPostResult> => {
    const inverseCommands = body.commands.map((command) => {
      if (command.op === 'invoke') throw new Error('unexpected invoke');
      const { control, targets } = command;
      const inverse = overrides.has(control)
        ? { op: 'set' as const, control, targets, value: overrides.get(control) }
        : { op: 'reset' as const, control, targets };
      if (command.op === 'set') overrides.set(control, command.value);
      else overrides.delete(control);
      return inverse;
    });
    saved = apply(saved, body.patches);
    return { ok: true, rev: ++rev, inverseCommands };
  });
  /** The running game. */
  const applyDesign = vi.fn();
  const store = createEditorSession({
    sessionId: 'session-a',
    leaseToken: 8,
    snapshot: { ...snapshot(), doc: shipped },
    api: { postTransaction, getSnapshot: async () => ({ ...snapshot(rev), doc: saved }) },
    applyDesign,
  });
  return { store, applyDesign, postTransaction, saved: () => saved };
}

export function setup(results: TransactionPostResult[], authoritative = snapshot()) {
  const postTransaction = vi.fn(async (body: TransactionBody) => {
    const result = results.shift() ?? { ok: true as const, rev: 99 };
    if (result.ok && result.inverseCommands === undefined && body.commands.some((command) => command.op === 'set')) {
      return { ...result, inverseCommands: [{ op: 'reset' as const, control: 'enemy.speed', targets: [entityId] }] };
    }
    return result;
  });
  const getSnapshot = vi.fn(async () => authoritative);
  const applyDesign = vi.fn();
  const store = createEditorSession({
    sessionId: 'session-a',
    leaseToken: 8,
    snapshot: snapshot(),
    retryDelayMs: 1,
    api: { postTransaction, getSnapshot },
    applyDesign,
  });
  return { store, postTransaction, getSnapshot, applyDesign };
}
