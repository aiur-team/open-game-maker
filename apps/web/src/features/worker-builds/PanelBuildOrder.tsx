import { workerBucket, workerStatus } from '../../routes/activity/useActivityGames';
import { BuildOrder } from './BuildOrder';
import { useWorkers } from './useWorkers';

/** The build order in the menu's Activity panel. The panel's own list leaves parked tasks out; the page's has them. */
export function PanelBuildOrder(props: { gameId: string; creatorId?: string; onBack(): void; onClose?(): void }) {
  const { activity, loading, error } = useWorkers([{ id: props.gameId }], undefined, props.creatorId, true);
  const tasks = activity
    .filter(({ worker }) => workerBucket(worker) === 'next')
    .map(({ worker: { ticket, title, state } }) => ({ key: ticket, ticket, title, status: workerStatus(state) }))
    .sort((left, right) => Number(left.ticket) - Number(right.ticket));
  return <BuildOrder {...props} planned={{ tasks, loading, error }} />;
}
