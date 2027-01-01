import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

import { GlassButton } from '../../../components/glass';
import { useSession } from '../../../lib/api/session';
import { hasOwnerRights } from '../../../routes/admin/guard';
import { useReleases } from '../../../routes/game/releases/api';
import { useBuilds, useVersionBranches } from '../../../routes/game/versions/api';
import { publishableBuild } from '../../../routes/game/versions/rules';
import '../../../routes/game/versions/versioning.css';
import { getGame } from '../../editor/api';
import { OfferClashes } from './OfferClash';
import { VersionsList } from './VersionsList';
import { VersionsMerge } from './VersionsMerge';
import { VersionsPublish } from './VersionsPublish';
import { VersionsRollback } from './VersionsRollback';
import type { StepProps } from './versions-step';
import type { VersionsStep, VersionsView } from './versions-view';
import './versions-tool.css';

/** What the window's head shows while a step is open. Without one it shows "Versions" and closes. */
export type VersionsHead = { title: string; onBack(): void };

function useVersions(gameId: string) {
  const game = useQuery({ queryKey: ['game', gameId], queryFn: () => getGame(gameId) });
  const releases = useReleases(gameId);
  const branches = useVersionBranches(gameId);
  const builds = useBuilds(gameId);
  const userId = useSession().data?.user.id;
  const rows = branches.data ?? [];
  const main = rows.find(({ name }) => name === 'main');
  const all = [game, releases, branches, builds];
  return {
    game: game.data,
    history: [...(releases.data?.releases ?? [])].reverse(),
    players: releases.data?.players,
    branches: rows,
    main,
    builds: builds.data,
    eligible: main ? publishableBuild(main, builds.data ?? []) : undefined,
    /* Publish, roll back and merge are the owner's and an administrator's. The API holds the same line. */
    owner: game.data !== undefined && hasOwnerRights(game.data, userId),
    pending: releases.isPending || branches.isPending,
    failed: releases.isError || branches.isError,
    settled: all.every(({ isPending }) => !isPending) && userId !== undefined,
    retry: () => void Promise.all(all.filter(({ isError }) => isError).map((query) => query.refetch())),
  };
}
export type Versions = ReturnType<typeof useVersions>;

/** The one Versions window's contents: the list, and publish, roll back and merge as steps in its place. */
export function VersionsTool({
  gameId,
  view = {},
  onNavigate,
  onLeave = onNavigate,
  onHead,
  onStep,
}: {
  gameId: string;
  /** What it opens on. */
  view?: VersionsView;
  /** A link was followed out of the window. */
  onNavigate?(): void;
  /** Closes the window without following a link. */
  onLeave?(): void;
  onHead?(head: VersionsHead | undefined): void;
  onStep?(step: VersionsStep | undefined): void;
}) {
  const versions = useVersions(gameId);
  const [wanted, setWanted] = useState(view.step);
  const [fromPress, setFromPress] = useState(false);
  const [title, setTitle] = useState('Versions');
  const rows = useRows(versions, view);
  const busy = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const told = useRef(onStep);
  told.current = onStep;

  const show = useCallback((step: VersionsStep | undefined) => {
    setWanted(step);
    setFromPress(true);
    told.current?.(step);
  }, []);
  const onBusy = useCallback((value: boolean) => {
    busy.current = value;
  }, []);
  const back = useCallback(() => {
    if (!busy.current) show(undefined);
  }, [show]);
  const props: StepProps = {
    gameId,
    onTitle: setTitle,
    onBusy,
    onDone: (version) => {
      if (version) rows.openVersion(version);
      show(undefined);
    },
  };
  const step = stepContent(versions, wanted, props, { fromPress, onStep: show, onLeave: () => onLeave?.() });
  const inStep = step !== undefined;
  useStepPlace(list, inStep);
  /* What cannot be shown now must not open by itself later. */
  useEffect(() => {
    if (versions.settled && wanted && !inStep) show(undefined);
  }, [versions.settled, wanted, inStep, show]);
  useLayoutEffect(() => {
    onHead?.(inStep ? { title, onBack: back } : undefined);
    return () => onHead?.(undefined);
  }, [onHead, inStep, title, back]);

  return (
    <>
      <div ref={list} className="mf-versions" hidden={inStep}>
        {versions.pending ? <p className="mf-note">Loading…</p> : null}
        {versions.failed ? (
          <p role="alert">
            Versions unavailable{' '}
            <GlassButton size="sm" onClick={versions.retry}>
              Try again
            </GlassButton>
          </p>
        ) : null}
        <OfferClashes gameId={gameId} owner={versions.owner} />
        <VersionsList gameId={gameId} versions={versions} rows={rows} onStep={show} onNavigate={onNavigate} />
      </div>
      {step}
    </>
  );
}

/** The step that is asked for, once it is known that this person may do it and that there is something to do it with. */
function stepContent(
  versions: Versions,
  step: VersionsStep | undefined,
  props: StepProps,
  { fromPress, onStep, onLeave }: { fromPress: boolean; onStep(step: VersionsStep): void; onLeave(): void },
) {
  const { game, owner, eligible, history, settled, branches } = versions;
  if (step === undefined || !settled || !game || !owner) return undefined;
  if (step.kind === 'publish')
    return eligible ? (
      <VersionsPublish {...props} buildId={eligible.id} publicRepo={game.repoVisibility === 'public'} />
    ) : undefined;
  if (step.kind === 'rollback') {
    const release = history.find(({ id }, index) => index > 0 && id === step.release);
    return release ? (
      <VersionsRollback key={release.id} {...props} release={release} fromPress={fromPress} />
    ) : undefined;
  }
  return <VersionsMerge {...props} merge={step} branches={branches} onStep={onStep} onLeave={onLeave} />;
}

/** The open rows: one in each list. Until something is pressed they are those that the window was opened on. */
function useRows({ main, history, branches }: Versions, view: VersionsView) {
  const [pressed, setPressed] = useState<{ row?: string }>();
  const [pressedOther, setPressedOther] = useState<{ row?: string }>();
  const [unfolded, setUnfolded] = useState(false);
  const asked = branches.find(({ id, name }) => id === view.version && name !== 'main')?.id;
  const row = pressed ? pressed.row : view.row === 'earlier' ? history[1]?.id : view.row;
  const other = pressedOther ? pressedOther.row : asked;
  return {
    row,
    toggle: (id: string) => setPressed({ row: row === id ? undefined : id }),
    other,
    toggleOther: (id: string) => setPressedOther({ row: other === id ? undefined : id }),
    unfolded: unfolded || asked !== undefined,
    /** Only one version behind "Other versions" opens with it. */
    unfold: () => {
      const only = branches.filter(({ name }) => name !== 'main');
      setUnfolded(true);
      if (only.length === 1) setPressedOther({ row: only[0]!.id });
    },
    openVersion: (id: string) => {
      if (id === main?.id) return setPressed({ row: 'main' });
      setUnfolded(true);
      setPressedOther({ row: id });
    },
  };
}
export type VersionRows = ReturnType<typeof useRows>;

/** A step starts at its top with Back in focus; the list comes back where it was, on the button that was pressed. */
function useStepPlace(list: RefObject<HTMLDivElement | null>, inStep: boolean) {
  const pressed = useRef<{ button: HTMLElement | null; top: number }>(undefined);
  useEffect(() => {
    const element = list.current;
    if (!element) return;
    const remember = ({ target }: MouseEvent) => {
      const button = target instanceof Element ? target.closest<HTMLElement>('button, a') : null;
      pressed.current = { button, top: element.closest('.mf-body')?.scrollTop ?? 0 };
    };
    element.addEventListener('click', remember, true);
    return () => element.removeEventListener('click', remember, true);
  }, [list]);
  useEffect(() => {
    if (!inStep) return;
    const scroller = list.current?.closest('.mf-body');
    const head = list.current?.closest('.mf-panel')?.querySelector<HTMLElement>('.mf-head button');
    if (scroller) scroller.scrollTop = 0;
    head?.focus({ preventScroll: true });
    return () => {
      if (scroller) scroller.scrollTop = pressed.current?.top ?? 0;
      const button = pressed.current?.button;
      (button?.isConnected ? button : head)?.focus({ preventScroll: true });
    };
  }, [list, inStep]);
}
