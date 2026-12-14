import { existsSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import type { PreparedSearchRank } from './search.js';
import type { CardIndex, ResolvedCard } from './types.js';

let worker: Worker | undefined;
let queue: Promise<unknown> = Promise.resolve();
const cachedRanks = new Map<string, PreparedSearchRank>();

/** Prepare ranks in bounded messages, retaining unchanged ranks across refreshes. */
export function prepareCatalogRanks(index: CardIndex): Promise<WeakMap<ResolvedCard, PreparedSearchRank>> {
  const task = queue.then(() => run(index));
  queue = task.catch(() => undefined);
  return task;
}

async function run(index: CardIndex): Promise<WeakMap<ResolvedCard, PreparedSearchRank>> {
  const rigs = new Set<string>();
  for (let at = 0; at < index.cards.length; at++) {
    if (at % 128 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
    const card = index.cards[at]!;
    if (card.card_type === 'asset' && card.anim) rigs.add(card.anim.target_rig_id);
  }
  const local = new URL('./catalog-rank-worker.js', import.meta.url);
  const compiled = existsSync(local) ? local : new URL('../dist/catalog-rank-worker.js', import.meta.url);
  if (!worker) {
    const created = new Worker(compiled, {
      execArgv: process.execArgv.filter((arg) => !arg.startsWith('--input-type')),
    });
    created.on('error', () => {
      if (worker === created) worker = undefined;
    });
    created.on('exit', () => {
      if (worker === created) worker = undefined;
    });
    worker = created;
  }
  const active = worker;
  active.ref();
  const exchange = (message: unknown) =>
    new Promise<unknown>((resolve, reject) => {
      const cleanup = () => {
        active.off('message', onMessage);
        active.off('error', onError);
        active.off('exit', onExit);
      };
      const onMessage = (result: unknown) => {
        cleanup();
        resolve(result);
      };
      const onError = (error: Error) => {
        cleanup();
        reject(error);
      };
      const onExit = (code: number) => {
        cleanup();
        reject(new Error(`catalogue rank worker exited (${code})`));
      };
      active.once('message', onMessage);
      active.once('error', onError);
      active.once('exit', onExit);
      active.postMessage(message);
    });
  try {
    await exchange({ type: 'start', rigs: [...rigs] });
    const result = new WeakMap<ResolvedCard, PreparedSearchRank>();
    const seen = new Set<string>();
    for (let at = 0; at < index.cards.length; at += 128) {
      const cards = index.cards.slice(at, at + 128);
      const ranks = (await exchange({ type: 'batch', cards })) as (PreparedSearchRank | null)[];
      cards.forEach((card, i) => {
        const rank = ranks[i] ?? cachedRanks.get(card.id);
        if (!rank) throw new Error('Catalogue rank worker returned an uncached rank');
        cachedRanks.set(card.id, rank);
        seen.add(card.id);
        result.set(card, rank);
      });
    }
    await exchange({ type: 'end' });
    let processed = 0;
    for (const id of cachedRanks.keys()) {
      if (++processed % 128 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
      if (!seen.has(id)) cachedRanks.delete(id);
    }
    return result;
  } catch (error) {
    worker = undefined;
    cachedRanks.clear();
    await active.terminate();
    throw error;
  } finally {
    active.unref();
  }
}
