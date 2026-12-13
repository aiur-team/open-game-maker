import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import type { CreditsDocument, GameManifest, PlayerSettings, SaveData } from '@ogm/contracts/browser';

import type { SaveContext } from '../../features/editor/api';
import type { GameFrameController } from '../../features/editor/frame';
import { handleGameEvent } from '../../features/editor/hud/achievements';
import type { SaveSlotId } from '../../features/editor/hud/saves';
import { loadSettings, saveSettings } from '../../features/editor/hud/settings';
import { pushToast } from '../../lib/notify/slice';
import { Icon } from '../../components/Icon';
import { GlassMenuItem } from '../../components/glass';
import { useOptionalGameMenu } from '../../app/GameMenu';
import { CreditsList } from './CreditsList';
import { SaveSlotsSheet } from './SaveSlotsSheet';
import { usePlatformSaves, type PlatformSaveApi } from './usePlatformSaves';
import { getCredits } from './credits';
import { loadBindings } from './control-bindings';
import { MenuPanel } from '../../features/game-menu/family/MenuPanel';
import { PlayRoot } from '../../features/game-menu/family/PlayRoot';
import { DeckExportSheet } from '../../features/handheld-export/DeckExportSheet';
import {
  AccessibilityPage,
  ControlsPage,
  GameOptionsPage,
  RunOptionsPage,
} from '../../features/game-menu/family/SettingsPages';
import '../../features/game-menu/game-menu.css';
import './pause-menu.css';
import type { BugCapture, BugReplay, FileBug } from '../../features/game-menu/BugComposer';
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
  pauseName?: string;
  resumeAt?: number;
  serverOffsetMs?: number;
  saveContext: SaveContext;
  saves: boolean;
  manualSaveSlots?: boolean;
  manualAutoSave?: boolean;
  /** A failed startup restore must not overwrite the existing automatic save. */
  saveWritesDisabled?: boolean;
  manualLoadDisabled?: boolean;
  setCloseLocked?(locked: boolean): void;
  onSaveSnapshot?(save: SaveData<unknown>): void;
  onSavePersisted?(save: SaveData<unknown>): void;
  /** The running build's save schema; absent when the build did not report one. */
  saveSchema?: number;
  /** The one older schema the build still migrates; absent when it cannot migrate. */
  migratesFrom?: number;
  saveApi?: PlatformSaveApi;
  toast?: (message: string) => void;
  creditsApi?: (gameId: string, buildId: string) => Promise<CreditsDocument>;
  onLeave?(): void;
  /** Starts the game over from a fresh frame; absent in room play, where one player cannot restart the match. */
  onRestart?(): void;
  onEdit?(): void;
  editDisabled?: boolean;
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

const defaultCreditsApi = (gameId: string, buildId: string) => getCredits(gameId, buildId);
const pausedHudOwners = new WeakMap<GameFrameController, symbol>();

function loadGameOptions(gameId: string, options: NonNullable<GameManifest['gameOptions']>) {
  let stored: unknown;
  try {
    stored = JSON.parse(localStorage.getItem(`ogm.game-options.${gameId}`) ?? '{}');
  } catch {
    stored = {};
  }
  return Object.fromEntries(
    options.map((option) => {
      const value =
        typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>)[option.id] : undefined;
      const valid =
        option.kind === 'toggle'
          ? typeof value === 'boolean'
          : option.kind === 'choice'
            ? typeof value === 'string' && option.choices.some((choice) => choice.value === value)
            : typeof value === 'number' &&
              Number.isFinite(value) &&
              value >= option.min &&
              value <= option.max &&
              Math.abs((value - option.min) / option.step - Math.round((value - option.min) / option.step)) < 1e-9;
      return [option.id, valid ? (value as boolean | string | number) : option.default];
    }),
  );
}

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
  pauseName,
  resumeAt,
  serverOffsetMs = 0,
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
  toast = pushToast,
  creditsApi = defaultCreditsApi,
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
  const setPausePanelVisible = gameMenu?.setPausePanelVisible;
  const setHostsPlayMenu = gameMenu?.setHostsPlayMenu;
  // The Menu orb opens this panel for as long as a game with a host pause is on screen (ticket 2155).
  useLayoutEffect(() => {
    setHostsPlayMenu?.(true);
    return () => setHostsPlayMenu?.(false);
  }, [setHostsPlayMenu]);
  // The game's own extras (a room invite) sit in More; players never get them (#1420).
  const hasExtras = !playerOnly && (gameMenu?.controls?.extras.length ?? 0) > 0;
  useLayoutEffect(() => {
    setPausePanelVisible?.(visible);
    return () => setPausePanelVisible?.(false);
  }, [setPausePanelVisible, visible]);
  const [detailSlot, setDetailSlot] = useState<SaveSlotId>();
  const [settings, setSettings] = useState<PlayerSettings>(() => loadSettings());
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

  const {
    slots,
    historyThumbnails,
    busy: saveBusy,
    load,
    save,
  } = usePlatformSaves({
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
    toast,
  });

  useEffect(() => {
    const stopEvent = frame.onEvent((kind, payload) => handleGameEvent(kind, payload, build, toast));
    const stopLoadError = frame.onSaveLoadError(() => toast('Load failed'));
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
    const normalized = saveSettings(settings);
    frame.setSettings({
      ...normalized,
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
    if (page !== 'pause') {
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
    if (!visible || (page === 'saves' && slots === undefined)) {
      setPage(visible ? 'more' : 'pause');
      setDetailSlot(undefined);
    }
  }, [page, slots, visible]);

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
    if (event.key !== 'Escape' || event.defaultPrevented) return;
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
  const store = (key: string, value: object | null) => {
    try {
      if (value) localStorage.setItem(key, JSON.stringify(value));
      else localStorage.removeItem(key);
    } catch {
      /* Storage is optional. */
    }
  };
  const update = (patch: Partial<PlayerSettings>) => setSettings((current) => ({ ...current, ...patch }));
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
      shown: manualSaveSlots && slots !== undefined,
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
  else if (page === 'controls')
    body = (
      <ControlsPage
        actions={actions ?? {}}
        defaults={controlBindings}
        bindings={controlBindings ? bindings : undefined}
        reservedKeys={controlReservedKeys}
        onChange={(next) => {
          setBindings(next);
          store(`ogm.controls.${gameId}`, next);
        }}
        onReset={() => {
          setBindings({ ...controlBindings });
          store(`ogm.controls.${gameId}`, null);
        }}
      />
    );
  else if (page === 'a11y') body = <AccessibilityPage settings={settings} onChange={update} />;
  else if (page === 'options')
    body = (
      <GameOptionsPage
        options={gameOptions ?? []}
        values={optionValues}
        onChange={(values) => {
          setOptionValues(values);
          store(`ogm.game-options.${gameId}`, values);
        }}
      />
    );
  else if (page === 'credits')
    body = (
      <>
        {credits === undefined && !creditsFailed ? <p className="mf-note">Loading…</p> : null}
        {creditsFailed ? <p role="alert">Unavailable</p> : null}
        {credits ? <CreditsList packs={credits.packs} /> : null}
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
                store(`ogm.game-options.${gameId}`, values);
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
      ) : visible && page === 'saves' && slots !== undefined ? (
        <SaveSlotsSheet
          slots={slots}
          historyThumbnails={historyThumbnails}
          detailSlot={detailSlot}
          busy={saveBusy}
          loadDisabled={manualLoadDisabled}
          saveDisabled={saveWritesDisabled || !frame.captureSave}
          manualAutoSave={manualAutoSave}
          onOpenSlot={setDetailSlot}
          onLoad={(id, revision) => {
            void load(id, revision).then((loaded) => {
              if (loaded) onResume();
            });
          }}
          onSave={save}
          onBack={() => setDetailSlot(undefined)}
          onEscape={() => setPage('more')}
          onClose={() => {
            setDetailSlot(undefined);
            setPage('pause');
          }}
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
            onKeyDown={page === 'more' ? undefined : handleMenuKeyDown}
          >
            {page === 'pause' ? (
              <PlayRoot
                pauseName={pauseName}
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
