import { lazyScreen } from '../../app/lazy-screen';
import type { ScreenRoute } from '../../app/screen';
import { useEffect, useState, type ReactNode } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { scopeTransport } from '../../features/scope-chat/transport';
import { readUnfinished } from '../../features/scope-chat/unfinished-copy';
import { keptStep, takeUnfinished, wizardMemory, WizardMemoryContext } from '../../features/scope-chat/wizard-memory';
import { GlassButton, GlassDialog } from '../../components/glass';
import { useSession } from '../../lib/api/session';
import { useAdminMe } from '../admin/api';
import { LastNewGameSheet } from './LastNewGameSheet';

export const NewGameScreen = lazyScreen(() => import('./NewGameScreen'), 'NewGameScreen');

/** A wizard closed with the app comes back at its step; the maker can still begin a different game (#3256). */
function ContinueSheet({ onContinue, onStartOver }: { onContinue: () => void; onStartOver: () => void }) {
  return (
    <GlassDialog
      title="Continue your new game?"
      onClose={onContinue}
      className="limit-reached"
      backdropClassName="limit-reached-scrim"
    >
      <div className="limit-reached-actions">
        <GlassButton onClick={onStartOver}>Start over</GlassButton>
        <GlassButton tone="go" onClick={onContinue}>
          Continue
        </GlassButton>
      </div>
    </GlassDialog>
  );
}

/** Opens the wizard once this device knows how far the maker's other devices got with the game (#5135). */
function UpToDate({ userId, children }: { userId: string; children: ReactNode }) {
  const [search, setSearch] = useSearchParams();
  const [state, setState] = useState<'asking' | 'moved' | 'ready'>('asking');
  useEffect(() => {
    if (state !== 'asking') return;
    let here = true;
    void readUnfinished(userId).then((copy) => {
      if (here) setState(copy !== undefined && takeUnfinished(userId, copy) ? 'moved' : 'ready');
    });
    return () => {
      here = false;
    };
  }, [userId, state]);
  // The step in this page's link is where this device was, so the wizard opens without it and takes the copy's.
  const oldStep = state === 'moved' && search.has('step');
  useEffect(() => {
    if (oldStep)
      setSearch((link) => new URLSearchParams([...link].filter(([name]) => name !== 'step')), { replace: true });
  }, [oldStep, setSearch]);
  if (state === 'moved' && !oldStep) setState('ready');
  return state === 'ready' ? children : null;
}

function MakerWizard({
  userId,
  waiting,
  canAnswerCommands,
  onReopen,
}: {
  userId: string;
  waiting: boolean;
  canAnswerCommands: boolean;
  onReopen: () => void;
}) {
  const [search, setSearch] = useSearchParams();
  // New Game links carry no step, so only a wizard that was under way picks up where it was: one named in the link
  // (a refresh) or one closed with the app. Opening one names the first step, so a refresh there keeps its picks too.
  const [closed] = useState(() => (search.has('step') ? undefined : keptStep(userId)));
  const underWay = search.has('step') || closed !== undefined;
  const [fresh] = useState(!underWay);
  const [asking, setAsking] = useState(closed !== undefined);
  const [memory] = useState(() => wizardMemory(userId, underWay, onReopen));
  const step = search.get('step');
  useEffect(() => {
    if (!step) setSearch((link) => new URLSearchParams([...link, ['step', closed ?? 'genre']]), { replace: true });
    else memory.write('step', step);
  }, [step, closed, memory, setSearch]);
  useEffect(() => {
    const leaving = () => {
      if (document.visibilityState === 'hidden') memory.send();
    };
    document.addEventListener('visibilitychange', leaving);
    return () => {
      document.removeEventListener('visibilitychange', leaving);
      memory.send();
    };
  }, [memory]);
  const [opened, setOpened] = useState(!waiting);
  if (!waiting && !opened) setOpened(true);
  if (!opened) return null;
  // Keep the active Talk draft alive while a renewed session is being checked.
  return (
    <div hidden={waiting} style={{ display: waiting ? 'none' : 'contents' }}>
      <WizardMemoryContext.Provider value={memory}>
        <NewGameScreen visible={!waiting} canAnswerCommands={canAnswerCommands} />
        {fresh && !waiting && <LastNewGameSheet />}
        {asking && !waiting && (
          <ContinueSheet
            onContinue={() => setAsking(false)}
            onStartOver={() => {
              const draft = memory.read<{ id: string }>('draft');
              if (draft) void scopeTransport.abandonSession('new-draft', draft.id).catch(() => undefined);
              memory.forget();
              setSearch(new URLSearchParams([['step', 'genre']]), { replace: true });
              onReopen();
            }}
          />
        )}
      </WizardMemoryContext.Provider>
    </div>
  );
}

function MakerScreen() {
  const { data: session } = useSession();
  const me = useAdminMe(Boolean(session));
  const userId = session?.user?.id;
  const [round, setRound] = useState(0);
  const waiting = me.isPending || me.isError || me.attested === false;
  /* Do not expose creation controls until the account's capability is known. */
  if (!userId) return null;
  if (!waiting && (me.data?.user?.id !== userId || me.data?.capability !== 'creator'))
    return <Navigate to="/all" replace />;
  return (
    <UpToDate key={`${userId}:${round}`} userId={userId}>
      <MakerWizard
        userId={userId}
        waiting={waiting}
        canAnswerCommands={me.data?.commandOwner === true}
        onReopen={() => setRound((count) => count + 1)}
      />
    </UpToDate>
  );
}

export const route: ScreenRoute = {
  path: '/new',
  element: <MakerScreen />,
  chrome: 'app',
  auth: 'required',
};
