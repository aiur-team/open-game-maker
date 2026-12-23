import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import type { CreditsDocument, GameManifest, SaveData } from '@ogm/contracts/browser';

import type { SaveContext } from '../../features/editor/api';
import type { GameFrameController } from '../../features/editor/frame';
import { handleGameEvent } from '../../features/editor/hud/achievements';
import type { SaveSlotId } from '../../features/editor/hud/saves';
import { roomNote } from '../../features/room/RoomEntry';
import type { RoomSessionSnapshot } from '../../features/room/session';
import { useGameSettings } from '../../features/settings/useGameSettings';
import { pushToast } from '../../lib/notify/slice';
import { Icon } from '../../components/Icon';
import { GlassMenuItem } from '../../components/glass';
import { useOptionalGameMenu } from '../../app/GameMenu';
import { CreditsList } from './CreditsList';
import { PlatformSavePanel, type PlatformSaveRecovery } from './PlatformSavePanel';
import { SnapshotShareRow } from './SnapshotShareRow';
import { usePausePanel } from './use-pause-panel';
import { usePlatformSaves, type PlatformSaveApi } from './usePlatformSaves';
export type { PlatformSaveApi } from './usePlatformSaves';
import { getCredits } from './credits';
import { loadBindings } from './control-bindings';
import { GameControlsSheet } from './GameControlsSheet';
import { loadGameOptions, storeGamePreference } from './game-options';
import { MenuPanel } from '../../features/game-menu/family/MenuPanel';
import { PlayRoot } from '../../features/game-menu/family/PlayRoot';
import { DeckExportSheet } from '../../features/handheld-export/DeckExportSheet';
import { AccessibilityPage, GameOptionsPage, RunOptionsPage } from '../../features/game-menu/family/SettingsPages';
import '../../features/game-menu/game-menu.css';
import './pause-menu.css';
import type { BugCapture, BugReplay, FileBug } from '../../features/game-menu/bug-capture';
import { BugReportSheet } from '../../features/game-menu/BugReportSheet';
import { moveMenuFocus } from '../../features/game-menu/family/menu-focus';
type Page = 'pause' | 'more' | 'controls' | 'a11y' | 'options' | 'saves' | 'credits' | 'bug' | 'download';

type PlatformHudProps = {
  build: 'draft' | 'published';
  frame: GameFrameController;
  gameId: string;
  gameTitle?: string;
  actions?: GameManifest['inputs']['actions'];
  controlBindings?: GameManifest['controlBindings'];
  controlReservedKeys?: GameManifest['controlReservedKeys'];
  gameOptions?: GameManifest['gameOptions'];
  /** The game's open run-start request (`host.runOptions`); the sheet shows while the pause menu is closed. */
  runOptions?: { title: string; options: readonly string[] };
  /** Answers the run-start sheet: Play, or backed out. */
  onRunOptionsClose?(play: boolean): void;
  open?: boolean;
  /** The global game menu pauses solo play while it is open; room play remains live. */
  paused: boolean;
  resumeDisabled?: boolean;
  checkpointing?: boolean;
  room?: RoomSessionSnapshot;
  saveContext: SaveContext;
  saves: boolean;
  manualSaveSlots?: boolean;
  manualAutoSave?: boolean;
  /** A failed startup restore must not overwrite the existing automatic save. */
  saveWritesDisabled?: boolean;
  manualLoadDisabled?: boolean;
  setCloseLocked?(locked: boolean): void;
  onSaveSnapshot?(save: SaveData<unknown>): void;
  onSavePersisted?(save: SaveData<unknown>, restored?: boolean): void;
  /** The running build's save schema; absent when the build did not report one. */
  saveSchema?: number;
  /** The one older schema the build still migrates; absent when it cannot migrate. */
  migratesFrom?: number;
  saveApi?: PlatformSaveApi;
  saveRecovery?: PlatformSaveRecovery;
  toast?: (message: string) => void;
  creditsApi?: (gameId: string, buildId: string) => Promise<CreditsDocument>;
  onLeave?(): void;
  /** Starts the game over from a fresh frame; absent in room play, where one player cannot restart the match. */
  onRestart?(): void;
  onEdit?(): void;
  editDisabled?: boolean | string;
  playerOnly?: boolean;
  hideDownload?: boolean;
  /** Receives the More page's container, where the studio menu shows the rest of the actions. */
  onMoreHost?(host: HTMLElement | null): void;
  /** Files a bug from the play menu; without it the menu offers none. */
  onFileBug?: FileBug;
  captureBugStills?(): Promise<BugCapture[]>;
  captureBugReplay?(): Promise<BugReplay | undefined>;
  /** The host's log that rides along with a bug. */
  bugLog?(): string;
  bugVersion?: string;
  bugPrivateIssue?: boolean;
  bugErrorCount?(): number;
  bugDictationOwner?: { gameId: string; creatorId: string };
  onResume(): void;
};

const pausedHudOwners = new WeakMap<GameFrameController, symbol>();

export function PlatformHud({
  build,
  frame,
  gameId,
  gameTitle,
  actions,
  controlBindings,
  controlReservedKeys,
  gameOptions,
  runOptions,
  onRunOptionsClose,
  open,
  paused,
  resumeDisabled,
  checkpointing = false,
  room,
  saveContext,
  saves,
  manualSaveSlots = false,
  manualAutoSave = false,
  saveWritesDisabled = false,
  manualLoadDisabled = false,
  setCloseLocked,
  onSaveSnapshot,
  onSavePersisted,
  saveSchema,
  migratesFrom,
  saveApi,
  saveRecovery,
  toast = pushToast,
  creditsApi = getCredits,
  onLeave,
  onRestart,
  onEdit,
  editDisabled,
  playerOnly = false,
  hideDownload = false,
  onMoreHost,
  onFileBug,
  captureBugStills,
  captureBugReplay,
  bugLog,
  bugVersion,
  bugPrivateIssue,
  bugErrorCount,
  bugDictationOwner,
  onResume,
}: PlatformHudProps) {
  const visible = open ?? paused;
  const gameMenu = useOptionalGameMenu();
  const setHostsPlayMenu = gameMenu?.setHostsPlayMenu;
  // The Menu orb opens this panel for as long as a game with a host pause is on screen (ticket 2155).
  useLayoutEffect(() => {
    setHostsPlayMenu?.(true);
    return () => setHostsPlayMenu?.(false);
  }, [setHostsPlayMenu]);
  const hasExtras = !playerOnly && (gameMenu?.controls?.extras.length ?? 0) > 0;
  usePausePanel(visible, frame, gameMenu?.setPausePanelVisible);
  const [detailSlot, setDetailSlot] = useState<SaveSlotId>();
  const [settings, update] = useGameSettings(gameId);
  const [page, setPage] = useState<Page>('pause');
  const [log, setLog] = useState('');
  const [reportErrorCount, setReportErrorCount] = useState(0);
  const [optionValues, setOptionValues] = useState<Record<string, boolean | string | number>>(() =>
    loadGameOptions(gameId, gameOptions ?? []),
  );
  const [bindings, setBindings] = useState<Record<string, string>>(() =>
    loadBindings(gameId, controlBindings, actions, controlReservedKeys),
  );
  const [credits, setCredits] = useState<CreditsDocument>();
  const [creditsFailed, setCreditsFailed] = useState(false);
  const resumeAt = room?.matchPause?.resumeAt;
  const serverOffsetMs = room?.serverOffsetMs ?? 0;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!resumeAt) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(timer);
  }, [resumeAt]);
  const resumeRef = useRef<HTMLButtonElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const playRef = useRef<HTMLButtonElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const saveModel = usePlatformSaves({
    frame,
    gameId,
    saves,
    saveWritesDisabled,
    manualLoadDisabled,
    setCloseLocked,
    onSaveSnapshot,
    onSavePersisted,
    saveSchema,
    migratesFrom,
    historySlot: visible && page === 'saves' ? detailSlot : undefined,
    saveContext,
    saveApi,
    restartForSave: saveRecovery?.restart,
    toast,
  });
  const { busy: saveBusy } = saveModel;
  const recovery =
    saves && saveRecovery && saveApi?.recovery
      ? { api: saveApi.recovery, accountLabel: saveRecovery.accountLabel }
      : undefined;
  const savesShown = recovery !== undefined || (manualSaveSlots && saveModel.slots !== undefined);

  useEffect(() => {
    const stopEvent = frame.onEvent((kind, payload) => handleGameEvent(kind, payload, build, toast));
    const stopLoadError = frame.onSaveLoadError((message) =>
      toast(message === 'Save failed' || message === 'Load failed; saving is off' ? message : 'Load failed'),
    );
    return () => {
      stopEvent();
      stopLoadError();
    };
  }, [build, frame, toast]);

  useEffect(() => {
    setOptionValues(loadGameOptions(gameId, gameOptions ?? []));
  }, [gameId, gameOptions]);

  useEffect(() => {
    setBindings(loadBindings(gameId, controlBindings, actions, controlReservedKeys));
  }, [gameId, controlBindings, actions, controlReservedKeys]);

  useEffect(() => {
    frame.setSettings({
      ...settings,
      ...(gameOptions?.length ? { gameOptions: optionValues } : {}),
      ...(controlBindings ? { keyboardBindings: bindings } : {}),
    });
  }, [frame, settings, gameOptions, optionValues, controlBindings, bindings]);

  useEffect(() => {
    /* The bug and Download pages manage their own focus. */
    if (!visible || page === 'bug' || page === 'download') return;
    const pauseTarget = resumeRef.current?.disabled ? moreRef.current : resumeRef.current;
    const target = page === 'pause' ? pauseTarget : backRef.current;
    if (!target) return;
    if (page !== 'pause' && page !== 'controls') {
      target.focus();
      return;
    }
    // Programmatic focus keeps keyboard access without showing the focus ring until keyboard input.
    target.dataset.programmaticFocus = 'true';
    const revealFocus = () => delete target.dataset.programmaticFocus;
    document.addEventListener('keydown', revealFocus);
    target.addEventListener('blur', revealFocus);
    target.focus();
    return () => {
      revealFocus();
      document.removeEventListener('keydown', revealFocus);
      target.removeEventListener('blur', revealFocus);
    };
  }, [page, visible]);

  useEffect(() => {
    if (!visible || (page === 'saves' && !savesShown)) {
      setPage(visible ? 'more' : 'pause');
      setDetailSlot(undefined);
    }
  }, [page, savesShown, visible]);

  /* Requested ids in the game's order; ids the manifest does not declare are dropped. */
  const runOptionList = runOptions
    ? runOptions.options.flatMap((id) => gameOptions?.find((option) => option.id === id) ?? [])
    : [];
  const runSheet = runOptions !== undefined && runOptionList.length > 0 && !visible;
  /* A request naming no declared option has nothing to show: answer it so the game falls back to its own screen. */
  const runOptionsUnknown = runOptions !== undefined && runOptionList.length === 0;
  useEffect(() => {
    if (runOptionsUnknown) onRunOptionsClose?.(false);
  }, [runOptionsUnknown, onRunOptionsClose]);
  useEffect(() => {
    if (runSheet) playRef.current?.focus();
  }, [runSheet]);

  useEffect(() => {
    if (!paused) return;
    const owner = Symbol();
    pausedHudOwners.set(frame, owner);
    frame.pause();
    return () => {
      // A remount can claim the same paused frame before the outgoing HUD releases it.
      queueMicrotask(() => {
        if (pausedHudOwners.get(frame) !== owner) return;
        pausedHudOwners.delete(frame);
        frame.resume();
        // Only now can the host's own pointer take the keyboard, in a game that has one.
        if (document.activeElement?.localName === 'iframe') frame.focusGame?.();
      });
    };
  }, [frame, paused]);

  useEffect(() => {
    setCredits(undefined);
    setCreditsFailed(false);
  }, [gameId, saveContext.buildId]);

  useEffect(() => {
    if (page !== 'credits' || credits !== undefined) return;
    let active = true;
    setCreditsFailed(false);
    void creditsApi(gameId, saveContext.buildId)
      .then((document) => {
        if (active) setCredits(document);
      })
      .catch(() => {
        if (active) setCreditsFailed(true);
      });
    return () => {
      active = false;
    };
  }, [credits, creditsApi, page, gameId, saveContext.buildId]);

  const back = () => {
    if (saveBusy) return;
    setPage(page === 'pause' || page === 'more' || page === 'bug' ? 'pause' : 'more');
  };
  const handleMenuKeyDown = (event: KeyboardEvent | React.KeyboardEvent<HTMLDivElement>) => {
    if (page === 'pause' || page === 'more') moveMenuFocus(event);
    if (event.key !== 'Escape' || event.defaultPrevented || event.repeat) return;
    event.preventDefault();
    if (page !== 'pause') back();
    else if (!resumeAt && !resumeDisabled) onResume();
  };
  const listenForMoreKeys = (shade: HTMLDivElement | null) => {
    if (!shade) return;
    // The game's extras are portaled here from StudioMenu, outside this React subtree.
    shade.addEventListener('keydown', handleMenuKeyDown);
    return () => shade.removeEventListener('keydown', handleMenuKeyDown);
  };
  const openBug = onFileBug
    ? () => {
        setLog(bugLog?.() ?? '');
        setReportErrorCount(bugErrorCount?.() ?? 0);
        setPage('bug');
      }
    : undefined;
  const label = paused ? 'Paused' : 'Game menu';
  const pages: Array<{ page: Page; title: string; icon: string; color: string; shown: boolean }> = [
    { page: 'controls', title: 'Controls', icon: 'versus', color: 'var(--blue-b)', shown: true },
    { page: 'a11y', title: 'Accessibility', icon: 'solo', color: 'var(--aqua-b)', shown: true },
    {
      page: 'options',
      title: 'Game options',
      icon: 'settings',
      color: 'var(--purple-b)',
      shown: !!gameOptions?.length,
    },
    {
      page: 'saves',
      title: 'Saves',
      icon: 'publish',
      color: 'var(--green-b)',
      shown: savesShown,
    },
    {
      page: 'download',
      title: 'Download',
      icon: 'download',
      color: 'var(--green-b)',
      shown: build === 'published' && !!saveContext.buildId && !hideDownload,
    },
    { page: 'credits', title: 'Credits', icon: 'credits', color: 'var(--yellow-b)', shown: true },
  ];
  const title = page === 'more' ? 'More' : pages.find((item) => item.page === page)?.title;
  let body: ReactNode;
  if (page === 'more')
    body = (
      <>
        <div className="mf-rows">
          <SnapshotShareRow action={gameMenu?.controls?.actions.find((action) => action.id === 'snapshot')} />
          {pages
            .filter((item) => item.shown)
            .map((item) => {
              const Row = item.page === 'download' ? GlassMenuItem : 'button';
              return (
                <Row key={item.page} type="button" className="mf-row" onClick={() => setPage(item.page)}>
                  <span className="mf-tint" style={{ '--k': item.color } as React.CSSProperties}>
                    <Icon name={item.icon} />
                  </span>
                  <span className="mf-grow">{item.title}</span>
                  <Icon name="caretRight" />
                </Row>
              );
            })}
        </div>
        {hasExtras ? <div ref={onMoreHost} className="pause-more-host" /> : null}
      </>
    );
  else if (page === 'a11y') body = <AccessibilityPage settings={settings} onChange={update} />;
  else if (page === 'options')
    body = (
      <GameOptionsPage
        options={gameOptions ?? []}
        values={optionValues}
        onChange={(values) => {
          setOptionValues(values);
          storeGamePreference(`ogm.game-options.${gameId}`, values);
        }}
      />
    );
  else if (page === 'credits')
    body = (
      <>
        <CreditsList lines={frame.state().manifest?.credits} packs={credits?.packs} />
        {creditsFailed ? <p role="alert">Unavailable</p> : credits ? null : <p className="mf-note">Loading…</p>}
      </>
    );

  return (
    <div className="platform-hud">
      {runSheet ? (
        <div className="platform-pause-shade mf mf-shade" data-gm-overlay-allowed data-gamepad-escape-target>
          <MenuPanel
            className="platform-pause-dialog"
            label={runOptions.title}
            title={runOptions.title}
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || event.defaultPrevented) return;
              event.preventDefault();
              onRunOptionsClose?.(false);
            }}
          >
            <RunOptionsPage
              options={runOptionList}
              values={optionValues}
              playRef={playRef}
              onChange={(values) => {
                setOptionValues(values);
                storeGamePreference(`ogm.game-options.${gameId}`, values);
              }}
              onPlay={() => onRunOptionsClose?.(true)}
            />
          </MenuPanel>
        </div>
      ) : null}
      {visible && page === 'bug' && onFileBug ? (
        <BugReportSheet
          log={log}
          gameTitle={gameTitle}
          version={bugVersion}
          privateIssue={bugPrivateIssue}
          errorCount={reportErrorCount}
          dictationOwner={bugDictationOwner}
          fileBug={onFileBug}
          captureStills={captureBugStills}
          captureReplay={captureBugReplay}
          onBack={back}
        />
      ) : visible && page === 'saves' && savesShown ? (
        <PlatformSavePanel
          model={saveModel}
          recovery={recovery}
          gameTitle={gameTitle}
          detailSlot={detailSlot}
          busy={saveBusy || checkpointing}
          loadDisabled={manualLoadDisabled}
          saveDisabled={saveWritesDisabled || !frame.captureSave}
          manualAutoSave={manualAutoSave}
          onOpenSlot={setDetailSlot}
          onBack={back}
          onClose={() => setPage('pause')}
          onResume={onResume}
        />
      ) : visible && page === 'controls' ? (
        <GameControlsSheet
          frame={frame}
          gameId={gameId}
          settings={settings}
          onChange={update}
          actions={actions ?? {}}
          defaults={controlBindings}
          bindings={controlBindings ? bindings : undefined}
          reservedKeys={controlReservedKeys}
          onBindings={(next) => {
            setBindings(next ?? { ...controlBindings });
            storeGamePreference(`ogm.controls.${gameId}`, next);
          }}
          backRef={backRef}
          onBack={back}
          onClose={onResume}
          resumeDisabled={!!(resumeAt || resumeDisabled)}
        />
      ) : visible && page === 'download' ? (
        <div
          className="platform-pause-shade ogm-glass-scrim deck-export-scrim"
          data-gm-overlay-allowed
          onMouseDown={(event) => {
            if (event.target instanceof Element && !event.target.closest('button:not(:disabled), a[href]')) {
              event.preventDefault();
            }
          }}
        >
          <DeckExportSheet
            onBack={back}
            onClose={onResume}
            resumeDisabled={!!(resumeAt || resumeDisabled)}
            onReport={openBug}
          />
        </div>
      ) : visible ? (
        <div
          ref={page === 'more' ? listenForMoreKeys : undefined}
          className="platform-pause-shade mf mf-shade"
          data-gm-overlay-allowed
          data-gamepad-escape-target
          onPointerDown={(event) => {
            if (event.target === event.currentTarget && page === 'pause' && !resumeAt && !resumeDisabled) onResume();
          }}
        >
          <MenuPanel
            className="platform-pause-dialog"
            label={page === 'pause' ? label : (title ?? label)}
            title={page === 'pause' ? (gameTitle ?? label) : (title ?? label)}
            onBack={page === 'pause' ? undefined : back}
            backRef={backRef}
            moreLabel={page === 'credits' ? 'Show more credits' : undefined}
            onKeyDown={page === 'more' ? undefined : handleMenuKeyDown}
          >
            {page === 'pause' ? (
              <PlayRoot
                note={roomNote(room, gameTitle ?? '')}
                countdown={resumeAt ? Math.max(1, Math.ceil((resumeAt - (now + serverOffsetMs)) / 1000)) : undefined}
                settings={settings}
                onSettings={update}
                resumeRef={resumeRef}
                moreRef={moreRef}
                resumeDisabled={resumeDisabled}
                editDisabled={editDisabled}
                onResume={onResume}
                onRestart={onRestart}
                onLeave={onLeave}
                onEdit={playerOnly ? undefined : onEdit}
                onBug={openBug}
                onMore={() => setPage('more')}
              />
            ) : (
              body
            )}
          </MenuPanel>
        </div>
      ) : null}
    </div>
  );
}
