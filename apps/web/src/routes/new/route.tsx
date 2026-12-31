import { lazyScreen } from '../../app/lazy-screen';
import type { ScreenRoute } from '../../app/screen';
import { useEffect, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { wizardMemory, WizardMemoryContext } from '../../features/scope-chat/wizard-memory';
import { useSession } from '../../lib/api/session';
import { useAdminMe } from '../admin/api';
import { LastNewGameSheet } from './LastNewGameSheet';

export const NewGameScreen = lazyScreen(() => import('./NewGameScreen'), 'NewGameScreen');

function MakerWizard({
  userId,
  waiting,
  canAnswerCommands,
}: {
  userId: string;
  waiting: boolean;
  canAnswerCommands: boolean;
}) {
  const [search, setSearch] = useSearchParams();
  // New Game links carry no step, so only a wizard that was under way picks up where it was. Opening one names the
  // first step, so a refresh there keeps its picks too.
  const underWay = search.has('step');
  const [fresh] = useState(!underWay);
  const [memory] = useState(() => wizardMemory(userId, underWay));
  useEffect(() => memory.forget, [memory]);
  useEffect(() => {
    if (!underWay) setSearch((link) => new URLSearchParams([...link, ['step', 'genre']]), { replace: true });
  }, [underWay, setSearch]);
  const [opened, setOpened] = useState(!waiting);
  if (!waiting && !opened) setOpened(true);
  if (!opened) return null;
  // Keep the active Talk draft alive while a renewed session is being checked.
  return (
    <div hidden={waiting} style={{ display: waiting ? 'none' : 'contents' }}>
      <WizardMemoryContext.Provider value={memory}>
        <NewGameScreen visible={!waiting} canAnswerCommands={canAnswerCommands} />
        {fresh && !waiting && <LastNewGameSheet />}
      </WizardMemoryContext.Provider>
    </div>
  );
}

function MakerScreen() {
  const { data: session } = useSession();
  const me = useAdminMe(Boolean(session));
  const userId = session?.user?.id;
  const waiting = me.isPending || me.isError || me.attested === false;
  /* Do not expose creation controls until the account's capability is known. */
  if (!userId) return null;
  if (!waiting && (me.data?.user?.id !== userId || me.data?.capability !== 'creator'))
    return <Navigate to="/all" replace />;
  return (
    <MakerWizard key={userId} userId={userId} waiting={waiting} canAnswerCommands={me.data?.commandOwner === true} />
  );
}

export const route: ScreenRoute = {
  path: '/new',
  element: <MakerScreen />,
  chrome: 'app',
  auth: 'required',
};
