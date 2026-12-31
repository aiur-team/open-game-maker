import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import type { EnergyView } from '@ogm/contracts/browser';
import { GlassButton, GlassDialog } from '../../components/glass';
import { energyKeys } from '../../features/energy/api';
import { agentsStartText } from '../../features/energy/LimitReached';
import { api } from '../../lib/api/client';

/** When new games start again if this is the last one of the week, null if it isn't, undefined until that is known. */
function useLastNewGame(): string | null | undefined {
  // Another screen may have read the count before the previous game was made, so it is read again here.
  const { data, isFetchedAfterMount } = useQuery({
    queryKey: energyKeys.view(),
    queryFn: () => api<EnergyView>('/energy'),
    refetchOnMount: 'always',
  });
  if (!isFetchedAfterMount) return undefined;
  const jobs = data?.weeklyJobs;
  return jobs && jobs.newGames.limit !== null && jobs.newGames.remaining === 1 ? jobs.resetsAt : null;
}

/** Tells a creator who starts the last new game of the week that it is the last, before they put work in (#4034). */
export function LastNewGameSheet() {
  const navigate = useNavigate();
  const answer = useLastNewGame();
  // The first answer stands: the game made here lowers the count, and that must not bring the sheet up at the end.
  const [resetsAt, setResetsAt] = useState(answer);
  if (resetsAt === undefined && answer !== undefined) setResetsAt(answer);
  if (!resetsAt) return null;
  const start = () => setResetsAt(null);
  return (
    <GlassDialog
      title="Last new game this week"
      onClose={start}
      className="limit-reached"
      backdropClassName="limit-reached-scrim"
    >
      <p className="limit-reached-when">
        New games start again <b>{agentsStartText(resetsAt)}</b>.
        <br />
        Editing your games doesn’t count.
      </p>
      <div className="limit-reached-actions">
        <GlassButton onClick={() => void navigate('/all')}>Not now</GlassButton>
        <GlassButton tone="go" onClick={start}>
          Start
        </GlassButton>
      </div>
    </GlassDialog>
  );
}
