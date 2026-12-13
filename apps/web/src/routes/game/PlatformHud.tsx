import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import type {
  CreditsDocument,
  GameManifest,
  PlayerSettings,
  SaveData,
  SaveImport,
  SaveListQuery,
  SaveSlot,
} from '@ogm/contracts/browser';

import {
  getOptionalSaveImports,
  getOptionalSaves,
  getSave,
  putSave,
  resolveSaveImport,
  type OptionalCapability,
  type SaveContext,
} from '../../features/editor/api';
import type { GameFrameController } from '../../features/editor/frame';
import { handleGameEvent } from '../../features/editor/hud/achievements';
import { saveSlotLoadable, storeSaveWrite, type SaveSlotId, type SaveWrite } from '../../features/editor/hud/saves';
import { loadSettings, saveSettings } from '../../features/editor/hud/settings';
import { pushToast } from '../../lib/notify/slice';
import { Icon } from '../../components/Icon';
import { useOptionalGameMenu } from '../../app/GameMenu';
import { CreditsList } from './CreditsList';
import { DeviceSaves } from './DeviceSaves';
import { getCredits } from './credits';
import { loadBindings } from './control-bindings';
import { MenuPanel } from '../../features/game-menu/family/MenuPanel';
import { PlayRoot } from '../../features/game-menu/family/PlayRoot';
import {
  AccessibilityPage,
  ControlsPage,
  GameOptionsPage,
  RunOptionsPage,
} from '../../features/game-menu/family/SettingsPages';
import '../../features/game-menu/game-menu.css';
import './pause-menu.css';
import { BugComposer, type BugCapture, type BugReplay, type FileBug } from '../../features/game-menu/BugComposer';

export type PlatformSaveApi = {
  list(gameId: string, query?: SaveListQuery, signal?: AbortSignal): Promise<OptionalCapability<{ slots: SaveSlot[] }>>;
  read(gameId: string, slotId: SaveSlotId): Promise<SaveData<unknown>>;
  write: SaveWrite;
  listImports?: typeof getOptionalSaveImports;
  resolveImport?: typeof resolveSaveImport;
};

type Page = 'pause' | 'more' | 'controls' | 'a11y' | 'options' | 'saves' | 'credits' | 'bug';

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
  /** A failed startup restore must not overwrite the existing automatic save. */
  saveWritesDisabled?: boolean;
  manualLoadDisabled?: boolean;
  setCloseLocked?(locked: boolean): void;
  onSavePersisted?(save: SaveData<unknown>, restored?: boolean): void;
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
  /** Receives the More page's container, where the studio menu shows the rest of the actions. */
  onMoreHost?(host: HTMLElement | null): void;
  /** Files a bug from the play menu; without it the menu offers none. */
  onFileBug?: FileBug;
  captureBugStills?(): Promise<BugCapture[]>;
  captureBugReplay?(): Promise<BugReplay | undefined>;
  /** The host's log that rides along with a bug. */
  bugLog?(): string;
  onResume(): void;
};

const defaultSaveApi: PlatformSaveApi = {
  list: getOptionalSaves,
  read: getSave,
  write: putSave,
  listImports: getOptionalSaveImports,
  resolveImport: resolveSaveImport,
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

/** The list request facts for the running build; without its schema the API compares each slot with its own head. */
function listQuery(saveSchema: number | undefined, migratesFrom: number | undefined): SaveListQuery | undefined {
  if (saveSchema === undefined) return undefined;
  return migratesFrom === undefined ? { schema: saveSchema } : { schema: saveSchema, migratesFrom };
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
  saveWritesDisabled = false,
  manualLoadDisabled = false,
  setCloseLocked,
  onSavePersisted,
  saveSchema,
  migratesFrom,
  saveApi = defaultSaveApi,
  toast = pushToast,
  creditsApi = defaultCreditsApi,
  onLeave,
  onRestart,
  onEdit,
  editDisabled,
  playerOnly = false,
  onMoreHost,
  onFileBug,
  captureBugStills,
  captureBugReplay,
  bugLog,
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
  const [slots, setSlots] = useState<SaveSlot[]>();
  const [saveImports, setSaveImports] = useState<SaveImport[]>([]);
  const [savesAvailable, setSavesAvailable] = useState(false);
  const [loadingSave, setLoadingSave] = useState(false);
  const loadingSaveRef = useRef(false);
  const [closingSaveLocked, setClosingSaveLocked] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<SaveSlotId>('auto');
  const [settings, setSettings] = useState<PlayerSettings>(() => loadSettings());
  const [page, setPage] = useState<Page>('pause');
  const [log, setLog] = useState('');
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
  const slotsRef = useRef(slots);
  const selectedSlotRef = useRef(selectedSlot);
  const saveContextRef = useRef(saveContext);
  const saveQueueRef = useRef(Promise.resolve());
  const importsAwaitingSlotRefresh = useRef(new Set<string>());
  const browseSaves = visible && (page === 'more' || page === 'saves') && savesAvailable;
  const showDeviceSaves = page === 'saves' && slots !== undefined;
  slotsRef.current = slots;
  selectedSlotRef.current = selectedSlot;
  saveContextRef.current = saveContext;

  const refreshImportSlots = useCallback(
    async (isCurrent: () => boolean = () => true): Promise<boolean> => {
      try {
        const refreshed = await saveApi.list(gameId, listQuery(saveSchema, migratesFrom), AbortSignal.timeout(10_000));
        if (!isCurrent()) return false;
        if (!refreshed.available) throw new Error('saves unavailable');
        slotsRef.current = refreshed.value.slots;
        setSlots(refreshed.value.slots);
        return true;
      } catch {
        if (isCurrent()) toast('Could not refresh save slots.');
        return false;
      }
    },
    [gameId, migratesFrom, saveApi, saveSchema, toast],
  );

  useEffect(() => {
    if (!manualSaveSlots) setSelectedSlot('auto');
  }, [manualSaveSlots]);

  useEffect(() => {
    if (!saves) {
      setSavesAvailable(false);
      setSlots(undefined);
      return;
    }
    let active = true;
    void saveApi
      .list(gameId, listQuery(saveSchema, migratesFrom))
      .then((result) => {
        if (!active) return;
        setSavesAvailable(result.available);
        setSlots(result.available ? result.value.slots : undefined);
      })
      .catch(() => {
        if (active) toast('Saves unavailable');
      });
    return () => {
      active = false;
    };
  }, [gameId, migratesFrom, saveApi, saveSchema, saves, toast]);

  useEffect(() => {
    if (!browseSaves || !saveApi.listImports) return;
    const listImports = saveApi.listImports;
    let active = true;
    const listPending = async () => {
      try {
        const result = await listImports(gameId);
        return result.available ? result.value.imports : undefined;
      } catch {
        if (active) toast('Could not check for device saves');
      }
    };
    const queueSlotRefresh = (discovered?: SaveImport[]) => {
      saveQueueRef.current = saveQueueRef.current.then(async () => {
        if (!active) return;
        const pending = discovered ?? (await listPending());
        if (!active) return;
        const awaiting = importsAwaitingSlotRefresh.current;
        // A device or another tab may have advanced the slot while this HUD was open.
        const refreshed = (pending !== undefined || awaiting.size > 0) && (await refreshImportSlots(() => active));
        if (!active || pending === undefined) return;

        const pendingIds = new Set(pending.map(({ id }) => id));
        if (refreshed) {
          for (const id of awaiting) {
            if (!pendingIds.has(id)) awaiting.delete(id);
          }
          setSaveImports(pending);
        } else {
          const retryIds = new Set(awaiting);
          setSaveImports((current) => [
            ...pending,
            ...current.filter(({ id }) => retryIds.has(id) && !pendingIds.has(id)),
          ]);
        }
      });
    };
    if (importsAwaitingSlotRefresh.current.size > 0) {
      // Wait for a local resolution before reconciling its retry card with the server.
      queueSlotRefresh();
    } else {
      // Pending imports are independent of browser autosave writes.
      void listPending().then((pending) => {
        if (!active || pending === undefined) return;
        setSaveImports(pending);
        queueSlotRefresh(pending);
      });
    }
    return () => {
      active = false;
      const retryIds = new Set(importsAwaitingSlotRefresh.current);
      setSaveImports((current) => current.filter(({ id }) => retryIds.has(id)));
    };
  }, [browseSaves, gameId, refreshImportSlots, saveApi, toast]);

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
    let active = true;
    const stopSave =
      savesAvailable && !saveWritesDisabled
        ? frame.onSaveWrite((payload) => {
            const selected = selectedSlotRef.current;
            const context = saveContextRef.current;
            saveQueueRef.current = saveQueueRef.current
              .then(async () => {
                try {
                  for (const slot of selected === 'auto' ? (['auto'] as const) : (['auto', selected] as const)) {
                    await storeSaveWrite(gameId, slot, payload, slotsRef.current ?? [], saveApi.write, context);
                  }
                  onSavePersisted?.(payload);
                } finally {
                  // A write whose response was lost may still have landed: reread the heads either way.
                  const result = await saveApi.list(gameId, listQuery(saveSchema, migratesFrom));
                  if (active) {
                    setSavesAvailable(result.available);
                    const nextSlots = result.available ? result.value.slots : undefined;
                    slotsRef.current = nextSlots;
                    setSlots(nextSlots);
                  }
                }
              })
              .catch(() => toast('Save failed'));
          })
        : () => undefined;
    const stopEvent = frame.onEvent((kind, payload) => handleGameEvent(kind, payload, build, toast));
    const stopLoadError = frame.onSaveLoadError(() => toast('Load failed'));
    return () => {
      active = false;
      stopSave();
      stopEvent();
      stopLoadError();
    };
  }, [
    build,
    frame,
    gameId,
    migratesFrom,
    onSavePersisted,
    saveApi,
    saveSchema,
    savesAvailable,
    saveWritesDisabled,
    toast,
  ]);

  useEffect(() => {
    /* The bug page focuses its own text box. */
    if (!visible || page === 'bug') return;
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
  }, [page, showDeviceSaves, visible]);

  useEffect(() => {
    if (!visible) setPage('pause');
  }, [visible]);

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

  const load = async (slotId: SaveSlotId) => {
    if (loadingSaveRef.current || manualLoadDisabled) return;
    const slot = slots?.find((candidate) => candidate.slotId === slotId);
    if (!saveSlotLoadable(slot)) return;
    loadingSaveRef.current = true;
    backRef.current?.focus();
    setCloseLocked?.(true);
    setClosingSaveLocked(true);
    setLoadingSave(true);
    const transaction = saveQueueRef.current.then(async () => {
      const restored = await frame.restoreSave(await saveApi.read(gameId, slotId));
      const latest = await saveApi.list(gameId, listQuery(saveSchema, migratesFrom));
      if (!latest.available) throw new Error('saves unavailable');
      await storeSaveWrite(gameId, 'auto', restored, latest.value.slots, saveApi.write, saveContextRef.current);
      onSavePersisted?.(restored, true);
      const refreshed = await saveApi.list(gameId, listQuery(saveSchema, migratesFrom));
      if (refreshed.available) {
        slotsRef.current = refreshed.value.slots;
        setSlots(refreshed.value.slots);
      }
      frame.confirmSaveRecovery();
    });
    saveQueueRef.current = transaction.catch(() => undefined);
    try {
      await transaction;
      setCloseLocked?.(false);
      onResume();
    } catch {
      toast('Load failed');
    } finally {
      loadingSaveRef.current = false;
      setCloseLocked?.(false);
      setClosingSaveLocked(false);
      setLoadingSave(false);
    }
  };

  const resolveImport = async (id: string, action: 'use' | 'dismiss') => {
    if (loadingSaveRef.current || !saveApi.resolveImport) return;
    const resolve = saveApi.resolveImport;
    loadingSaveRef.current = true;
    backRef.current?.focus();
    setLoadingSave(true);
    // Either action may discover a copied save after the player closes the sheet.
    importsAwaitingSlotRefresh.current.add(id);
    const transaction = saveQueueRef.current.then(async () => {
      const result = await resolve(gameId, id, action);
      if (result === 'already-resolved') toast('This device save was already resolved.');
      if (action === 'use' || result === 'already-resolved') {
        // Keep Use available for an idempotent retry if the copy lands before the slot list can be refreshed.
        if (!(await refreshImportSlots())) return;
      }
      importsAwaitingSlotRefresh.current.delete(id);
      setSaveImports((current) => current.filter((item) => item.id !== id));
    });
    saveQueueRef.current = transaction.catch(() => undefined);
    try {
      await transaction;
    } catch {
      toast(
        action === 'use'
          ? 'Could not copy the device save. Try again.'
          : 'Could not dismiss the device save. Try again.',
      );
    } finally {
      loadingSaveRef.current = false;
      setLoadingSave(false);
    }
  };

  const back = () => {
    if (loadingSaveRef.current) return;
    setPage(page === 'pause' || page === 'more' || page === 'bug' ? 'pause' : 'more');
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
      shown: savesAvailable && slots !== undefined && (manualSaveSlots || slots.length > 0 || saveImports.length > 0),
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
            .map((item) => (
              <button key={item.page} type="button" className="mf-row" onClick={() => setPage(item.page)}>
                <span className="mf-tint" style={{ '--k': item.color } as React.CSSProperties}>
                  <Icon name={item.icon} />
                </span>
                <span className="mf-grow">{item.title}</span>
                <Icon name="caretRight" />
              </button>
            ))}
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
      {visible ? (
        <div
          className={`platform-pause-shade mf ${showDeviceSaves ? 'ogm-glass-scrim' : 'mf-shade'}`}
          data-gm-overlay-allowed
          data-gamepad-escape-target
          onPointerDown={(event) => {
            if (event.target === event.currentTarget && page === 'pause' && !resumeAt && !resumeDisabled) onResume();
          }}
          onKeyDown={(event) => {
            if (event.defaultPrevented || (page !== 'pause' && page !== 'more' && page !== 'saves')) return;
            const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
            if (!forward && event.key !== 'ArrowLeft' && event.key !== 'ArrowUp') return;
            const buttons = Array.from(
              event.currentTarget.querySelectorAll<HTMLButtonElement>(
                'button:not(:disabled):not([aria-disabled="true"])',
              ),
            ).filter((button) => button.tabIndex >= 0 && !button.closest('[hidden], [inert]'));
            const index = buttons.findIndex((button) => button === event.target);
            if (index < 0) return;
            event.preventDefault();
            buttons[(index + (forward ? 1 : -1) + buttons.length) % buttons.length]?.focus();
          }}
        >
          {showDeviceSaves ? (
            <DeviceSaves
              imports={saveImports}
              slots={slots}
              selectedSlot={selectedSlot}
              manualSaveSlots={manualSaveSlots}
              manualLoadDisabled={manualLoadDisabled}
              busy={loadingSave}
              closeLocked={closingSaveLocked}
              closeRef={backRef}
              onClose={() => {
                if (!closingSaveLocked) setPage('pause');
              }}
              onResolve={(id, action) => void resolveImport(id, action)}
              onSelect={setSelectedSlot}
              onLoad={(id) => {
                if (manualSaveSlots) setSelectedSlot(id);
                void load(id);
              }}
            />
          ) : (
            <MenuPanel
              className="platform-pause-dialog"
              label={page === 'pause' ? label : page === 'bug' ? 'File a bug' : (title ?? label)}
              title={page === 'pause' ? (gameTitle ?? label) : (title ?? label)}
              onBack={page === 'pause' || page === 'bug' ? undefined : back}
              backRef={backRef}
              bare={page === 'bug'}
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || event.defaultPrevented) return;
                event.preventDefault();
                if (page !== 'pause') back();
                else if (!resumeAt && !resumeDisabled) onResume();
              }}
            >
              {page === 'bug' && onFileBug ? (
                <BugComposer
                  backRef={backRef}
                  log={log}
                  fileBug={onFileBug}
                  captureStills={captureBugStills}
                  captureReplay={captureBugReplay}
                  onBack={() => setPage('pause')}
                />
              ) : page === 'pause' ? (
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
                  onBug={
                    onFileBug
                      ? () => {
                          setLog(bugLog?.() ?? '');
                          setPage('bug');
                        }
                      : undefined
                  }
                  onMore={() => setPage('more')}
                />
              ) : (
                body
              )}
            </MenuPanel>
          )}
        </div>
      ) : null}
    </div>
  );
}
