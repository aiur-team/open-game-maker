import type { ScreenRoute } from '../../app/screen';
import { useState } from 'react';
import { Navigate } from 'react-router';
import { useSession } from '../../lib/api/session';
import { useAdminMe } from '../admin/api';
import { NewGameScreen } from './NewGameScreen';

function MakerWizard({ waiting, canAnswerCommands }: { waiting: boolean; canAnswerCommands: boolean }) {
  const [opened, setOpened] = useState(!waiting);
  if (!waiting && !opened) setOpened(true);
  if (!opened) return null;
  // Keep the active Talk draft alive while a renewed session is being checked.
  return (
    <div hidden={waiting} style={{ display: waiting ? 'none' : 'contents' }}>
      <NewGameScreen visible={!waiting} canAnswerCommands={canAnswerCommands} />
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
  return <MakerWizard key={userId} waiting={waiting} canAnswerCommands={me.data?.commandOwner === true} />;
}

export const route: ScreenRoute = {
  path: '/new',
  element: <MakerScreen />,
  chrome: 'app',
  auth: 'required',
};
