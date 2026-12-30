import { useState } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router';

import { VersionsTool } from '../../../features/game-menu/family/VersionsTool';
import { mergeView, releasesView, viewFrom, withStep } from '../../../features/game-menu/family/versions-view';
import { VersionsWindow } from '../../../features/game-menu/family/VersionsWindow';

/** The Versions window at its own address, which names the open step. */
export function VersionsPage() {
  const { gameId = '' } = useParams();
  const [query, setQuery] = useSearchParams();
  const [view] = useState(() => viewFrom(query));
  const navigate = useNavigate();
  const leave = () =>
    navigate(`/g/${encodeURIComponent(gameId)}${view.version ? `?v=${encodeURIComponent(view.version)}` : ''}`);
  return (
    <VersionsWindow backdrop onClose={leave}>
      {(onHead) => (
        <VersionsTool
          gameId={gameId}
          view={view}
          onLeave={leave}
          onHead={onHead}
          onStep={(step) => setQuery((current) => withStep(current, step), { replace: true })}
        />
      )}
    </VersionsWindow>
  );
}

const versionsAt = (gameId: string, query: URLSearchParams) => {
  const search = query.toString();
  return `/g/${encodeURIComponent(gameId)}/versions${search ? `?${search}` : ''}`;
};

/** /g/:gameId/releases was a page of its own. */
export function ReleasesAddress() {
  const { gameId = '' } = useParams();
  const [query] = useSearchParams();
  return <Navigate replace to={versionsAt(gameId, releasesView(query))} />;
}

/** /g/:gameId/merge/:planId? was a page of its own. */
export function MergeAddress() {
  const { gameId = '', planId } = useParams();
  const [query] = useSearchParams();
  return <Navigate replace to={versionsAt(gameId, mergeView(query, planId))} />;
}
