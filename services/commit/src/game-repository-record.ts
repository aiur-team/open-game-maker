import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';

import type { PastLeft } from '@ogm/contracts';

/**
 * How far the service got with one game's repository. `creating` is written before GitHub is asked, so after a stop the
 * service knows that a repository of this name may be its own.
 */
export type GameRepositoryRecord = {
  owner: string;
  name: string;
  step: 'reserved' | 'creating' | 'created' | 'committed';
  /** GitHub's id, once created. */
  id?: number;
  /** The commit that added the template to `main`. */
  sha?: string;
  /** Set for a copy that starts without the original's history. */
  pastLeft?: PastLeft;
};

/** One small file per game, replaced whole, so a stopped service leaves the old step or the new one. */
export class GameRepositoryRecords {
  readonly #directory: string;

  constructor(dataDirectory: string) {
    this.#directory = join(dataDirectory, 'commit', 'game-repositories');
  }

  #file(gameId: string): string {
    if (!/^[A-Za-z0-9_-]{1,128}$/u.test(gameId)) throw new Error('invalid game ID');
    return join(this.#directory, `${gameId}.json`);
  }

  async read(gameId: string): Promise<GameRepositoryRecord | undefined> {
    try {
      return JSON.parse(await readFile(this.#file(gameId), 'utf8')) as GameRepositoryRecord;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  }

  async write(gameId: string, record: GameRepositoryRecord): Promise<void> {
    const file = this.#file(gameId);
    await mkdir(this.#directory, { recursive: true, mode: 0o700 });
    const temporary = `${file}.${randomUUID()}.tmp`;
    const handle = await open(temporary, 'wx', 0o600);
    try {
      await handle.writeFile(`${JSON.stringify(record)}\n`, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, file);
  }
}
