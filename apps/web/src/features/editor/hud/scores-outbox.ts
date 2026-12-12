import type { WebScoreSubmit } from '@ogm/contracts';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

export type PendingScore = {
  gameId: string;
  body: WebScoreSubmit;
  createdAt: number;
  attempts: number;
  nextAttemptAt: number;
};

interface ScoresDatabase extends DBSchema {
  pending: {
    key: [string, string];
    value: PendingScore & { accountId: string; id: string };
    indexes: { account: string };
  };
}

export class ScoresOutbox {
  private constructor(
    private readonly accountId: string,
    private readonly database: IDBPDatabase<ScoresDatabase>,
  ) {}

  static async open(accountId: string, name = 'ogm-scores'): Promise<ScoresOutbox> {
    const database = await openDB<ScoresDatabase>(name, 1, {
      upgrade(db) {
        const pending = db.createObjectStore('pending', { keyPath: ['accountId', 'id'] });
        pending.createIndex('account', 'accountId');
      },
    });
    return new ScoresOutbox(accountId, database);
  }

  async enqueue(entry: PendingScore): Promise<void> {
    await this.database.put('pending', { ...entry, accountId: this.accountId, id: entry.body.id });
  }

  async pending(): Promise<PendingScore[]> {
    const entries = await this.database.getAllFromIndex('pending', 'account', this.accountId);
    return entries.sort((left, right) => left.createdAt - right.createdAt);
  }

  async remove(id: string): Promise<void> {
    await this.database.delete('pending', [this.accountId, id]);
  }

  close(): void {
    this.database.close();
  }
}
