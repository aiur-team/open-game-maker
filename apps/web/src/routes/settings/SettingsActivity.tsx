import { Link } from 'react-router';
import { Icon } from '../../components/Icon';
import { isTerminal } from '../../features/build-chat/jobs';
import { useWorkers } from '../../features/worker-builds/useWorkers';
import { countLine, jobBucket, useActivityGames, useActivityJobs, workerBucket } from '../activity/useActivityGames';

/** The Activity row, for accounts that have activity to see. */
export function SettingsActivity() {
  const activity = useActivityGames();
  const { creatorId, games } = activity;
  const { adminJobs, list } = useActivityJobs(games, activity);
  const workers = useWorkers(games, undefined, creatorId, true);
  if (!creatorId) return null;
  const buckets = [
    ...workers.activity.map(({ worker }) => workerBucket(worker)),
    ...list.filter((job) => !isTerminal(job.state) && games.some((game) => game.id === job.gameId)).map(jobBucket),
  ];
  return (
    <Link className="ogm-glass-row ogm-surface-card settings-row" to="/all/activity">
      <span className="settings-icon settings-icon-activity">
        <Icon name="activity" />
      </span>
      <span className="settings-grow">
        Activity
        {!workers.loading && !workers.error && !adminJobs.isLoading && !adminJobs.isError && (
          <small>{countLine(buckets)}</small>
        )}
      </span>
      <Icon name="caretRight" />
    </Link>
  );
}
