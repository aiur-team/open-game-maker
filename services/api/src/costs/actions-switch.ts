import type { GitHubRequest } from '@ogm/builder';
import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';

const KEY = 'costs.actions_off';
type Off = { repo: string; id: number };

/**
 * GitHub Actions runs on GitHub, so the only real stop is to disable the workflows there: a pull request then gets no
 * checks and waits. Needs the intake token's Actions write permission; without it GitHub refuses, and so does the stop.
 */
export type ActionsSwitch = { off(): Promise<void>; on(): Promise<void> };

const parts = (repo: string) => {
  const [owner, name] = repo.split('/');
  return { owner: owner!, repo: name! };
};

export function createActionsSwitch(db: Db, request: GitHubRequest, repos: readonly string[]): ActionsSwitch {
  // Only what this switch turned off is ever turned on again.
  const read = (): Off[] => {
    const row = db.select().from(schema.appMeta).where(eq(schema.appMeta.key, KEY)).get();
    return row ? (JSON.parse(row.value) as Off[]) : [];
  };
  const write = (off: Off[]) => {
    const value = JSON.stringify(off);
    db.insert(schema.appMeta)
      .values({ key: KEY, value })
      .onConflictDoUpdate({ target: schema.appMeta.key, set: { value } })
      .run();
  };
  return {
    async off() {
      for (const repo of repos) {
        const { data } = await request('GET /repos/{owner}/{repo}/actions/workflows', {
          ...parts(repo),
          per_page: 100,
        });
        const { workflows = [] } = data as { workflows?: { id: number; state: string }[] };
        for (const { id, state } of workflows) {
          if (state !== 'active') continue;
          // Noted first: after a crash in between it is turned on again, which changes nothing for an active one.
          const off = read();
          if (!off.some((entry) => entry.repo === repo && entry.id === id)) write([...off, { repo, id }]);
          await request('PUT /repos/{owner}/{repo}/actions/workflows/{workflow_id}/disable', {
            ...parts(repo),
            workflow_id: id,
          });
        }
      }
    },
    async on() {
      for (const { repo, id } of read()) {
        await request('PUT /repos/{owner}/{repo}/actions/workflows/{workflow_id}/enable', {
          ...parts(repo),
          workflow_id: id,
        }).catch((error: unknown) => {
          // A workflow deleted meanwhile has nothing to turn on.
          if ((error as { status?: number }).status !== 404) throw error;
        });
        write(read().filter((entry) => entry.repo !== repo || entry.id !== id));
      }
    },
  };
}
