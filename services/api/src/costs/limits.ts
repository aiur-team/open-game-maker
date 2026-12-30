import type { AppDeps } from '../app/types.js';
import { adminEmails } from '../energy/threshold-mail.js';
import { controlRows, markAlerted } from './controls.js';
import { type CostTarget, PROVIDERS, TOTAL } from './providers.js';
import { isStopped } from './stops.js';
import { stopCosts, type StopDeps } from './sync.js';
import { costsView } from './view.js';

type Deps = StopDeps & Pick<AppDeps, 'registry'>;

const nameOf = (id: CostTarget) => (id === 'total' ? TOTAL : PROVIDERS.find((provider) => provider.id === id)!).name;
const dollars = (usd: number) => `$${usd.toFixed(2)}`;

/**
 * Compares what is spent with the limits admins saved: at 80 % each admin gets one mail per period, and at the limit the
 * provider stops by itself where an admin turned that on. A provider without a reading or a saved limit is left alone.
 */
export async function checkLimits(deps: Deps, now: Date, maintainers: ReadonlySet<string> = new Set()): Promise<void> {
  const { db, log } = deps;
  const view = costsView(db, now);
  const costs = [{ id: 'total' as const, ...view.total }, ...view.providers];
  const rows = controlRows(db);
  const later = (time: string | null | undefined) => !!time && Date.parse(time) > now.getTime();
  for (const { id, spentUsd, resetsAt } of costs) {
    const row = rows.get(id);
    if (!row?.limitMicroUsd || spentUsd === null) continue;
    const limitUsd = row.limitMicroUsd / 1_000_000;
    const over = spentUsd >= limitUsd;
    const off = row.stoppedAt !== null || (id !== 'total' && isStopped(db, id));
    if (over && row.autoStop && !off && !later(row.waivedUntil)) {
      await stopCosts(deps, id, 'limit', now).catch((error: unknown) =>
        log({ event: 'admin-alert', code: 'cost_auto_stop_failed', provider: id, error: (error as Error).message }),
      );
    }
    const mail = deps.registry.mailSender;
    if (spentUsd < limitUsd * 0.8 || later(row.alertedUntil) || !mail) continue;
    // Marked first, so two checks at once send one mail; unmarked when it reached nobody, so the next check tries again.
    markAlerted(db, id, resetsAt);
    const sent = await Promise.allSettled(
      adminEmails(db, maintainers).map((to) =>
        mail.send({
          to,
          subject: `${nameOf(id)}: ${over ? 'limit reached' : 'over 80% of the limit used'}`,
          text: `${nameOf(id)}: ${dollars(spentUsd)} of the ${dollars(limitUsd)} limit is spent. The period ends ${resetsAt.slice(0, 10)}. Limits and stops are in Admin > Resources.`,
        }),
      ),
    );
    if (!sent.some(({ status }) => status === 'fulfilled')) {
      markAlerted(db, id, null);
      log({ event: 'cost_alert_failed', provider: id });
    }
  }
}
