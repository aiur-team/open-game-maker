import { useEffect, useRef, useState } from 'react';
import { thingOf, type ArenaPlacement, type GameManifest } from '@ogm/contracts/browser';
import { FocusZone, useFocusable } from '../../lib/input';
import { setPlayMode } from '../../lib/input/gamepad';
import { pushToast } from '../../lib/notify/slice';
import { tooLongForBridge } from './arena-layout';
import { usePadReset } from './arena-pad-reset';
import { forget, type PendingOperation } from './arena-pending';
import { normalizeFramePoint, stepCursor } from './canvas';
import { EDITOR_FOCUS_ZONES } from './focus';
import type { GameFrameController } from './frame';
import { useTestValues, type TestValues } from './test-values';

export type Enemy = NonNullable<NonNullable<GameManifest['editorPanels']>[number]['arena']>['enemies'][number];

const CLOSE_FAILED = 'Could not close the arena. Saving is paused. Use Retry arena close.';
const RESET_TIMED_OUT = 'Arena reset timed out. Select Reset to try again.';
const UPDATE_FAILED = 'Could not update the arena. Try again.';
const ARENA_ACK_TIMEOUT_MS = 5_000;

/** Told of the layout after each change to it, with the one before; without one where the layout went back by itself. */
type ArenaListener = (layout: ArenaPlacement[], before?: ArenaPlacement[]) => void;

export type ArenaControls = {
  active: boolean;
  selected?: string;
  layout: ArenaPlacement[];
  /** What Play plays: the layout, or the tested card in its place. */
  played(): ArenaPlacement[];
  playing: boolean;
  pending: number;
  available: boolean;
  focusSuspended?: boolean;
  recoveryRequired: boolean;
  /** Switches for the next tries only. */
  tests: TestValues;
  error?: string;
  /** Show the arena, with what is placed in it. */
  open(): void;
  /** Pick what to place. An approved asset is placed under its subcategory, which `enemy` then names. */
  select(enemy: Enemy, asset?: string): void;
  /** Put the picked card down; the arena stays open. */
  disarm(): void;
  /** Change the layout as one step, opening the arena where it is closed. False where it cannot change now. */
  edit(change: (layout: ArenaPlacement[]) => ArenaPlacement[]): boolean;
  watch(listener: ArenaListener): () => void;
  remove(id: string): void;
  /** Start the arena. With `orRun`, one with nothing in it closes instead, and the creator's own run goes on. */
  play(orRun?: boolean): void;
  /** Play this layout instead of the placed one, which is kept. Play repeats it until the placed one changes. */
  test(layout: ArenaPlacement[]): void;
  reset(): void;
  /** Take everything out: while editing one step to undo, while playing until Reset puts it back. */
  clear(): void;
  /** The fight from its start, as Reset and Play; or out of it into the run of the game. Both go on playing. */
  again(): void;
  leave(): void;
  /** Go back to editing. With `stay`, the placed things stand where they did; a tested card leaves the arena. */
  stop(stay?: boolean): void;
  close(cancelPending?: boolean): void;
  /** Place the picked card, as one change to the layout: its new id, or nothing where the game has no spot for it. */
  place(point: { x: number; y: number }): Promise<string | undefined>;
};

const newThing = (
  { id, asset, data }: Enemy & { asset?: string },
  position: ArenaPlacement['position'],
): ArenaPlacement => ({
  id: crypto.randomUUID(),
  enemy: id,
  ...(asset === undefined ? {} : { asset }),
  position,
  ...(data === undefined ? {} : { data: structuredClone(data) }),
});

const sameThings = (one: ArenaPlacement[], other: ArenaPlacement[]) =>
  one.length === other.length && one.every((entry, index) => entry === other[index]);

/** Tells its listeners at once, not on the next render, so that they hear every change in order. */
function useLayoutNews() {
  const [news] = useState(() => {
    const listeners = new Set<ArenaListener>();
    const tell: ArenaListener = (layout, before) => listeners.forEach((listener) => listener(layout, before));
    const watch: ArenaControls['watch'] = (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    };
    return { tell, watch };
  });
  return news;
}

/** Arena layouts live for the editor session; game data is copied, never interpreted by the host. */
export function useArena(
  frame: GameFrameController | undefined,
  session: string,
  setPlaying: (playing: boolean) => void,
  menuOpen = false,
  available = true,
): ArenaControls {
  const [active, setActive] = useState(false);
  const [layout, setLayout] = useState<ArenaPlacement[]>([]);
  const [selected, setSelected] = useState<Enemy & { asset?: string }>();
  const [playing, setArenaPlaying] = useState(false);
  const [pending, setPending] = useState(0);
  const [closePending, setClosePending] = useState(false);
  const [recoveryRequired, setRecoveryRequired] = useState(false);
  const [error, setError] = useState<string>();
  const current = useRef({
    active,
    layout,
    tested: undefined as ArenaPlacement[] | undefined,
    selected,
    playing,
    frame,
    recoveryRequired,
    pending: 0,
    closePending: false,
    closing: false,
    generation: 0,
    arenaSession: 0,
  });
  const resetRef = useRef<() => void>(() => undefined);
  const pendingOperations = useRef(new Map<string, PendingOperation>());
  /** The layout each sent change replaced, while the game can still refuse that change. */
  const replaced = useRef(new Map<string, ArenaPlacement[]>());
  const { tell, watch } = useLayoutNews();
  const { tests, sent } = useTestValues(frame, session, () => current.current.active);
  const operationSequence = useRef(0);
  const recoverySequence = useRef(0);
  const operation = useRef<
    | {
        id: string;
        phase: 'edit' | 'play' | 'reset' | 'close';
        beforeClose?: { id: string; phase: 'edit' | 'reset' };
      }
    | undefined
  >(undefined);
  current.current.active = active;
  current.current.layout = layout;
  current.current.selected = selected;
  current.current.playing = playing;
  current.current.frame = frame;
  current.current.recoveryRequired = recoveryRequired;
  /** Nothing can be changed now. */
  const isHeld = () => current.current.closePending || current.current.recoveryRequired;
  const updateClosePending = () => {
    const waiting = [...pendingOperations.current.values()].some((entry) => entry.phase === 'close' && !entry.timedOut);
    current.current.closePending = waiting;
    setClosePending(waiting);
  };
  const failClose = (sequence: number) => {
    const state = current.current;
    recoverySequence.current = Math.max(recoverySequence.current, sequence);
    state.frame?.setMode('edit');
    state.active = true;
    state.playing = false;
    state.recoveryRequired = true;
    setActive(true);
    setArenaPlaying(false);
    setPlaying(false);
    setRecoveryRequired(true);
    setError(CLOSE_FAILED);
    pushToast(CLOSE_FAILED);
  };
  useEffect(() => {
    current.current.generation += 1;
    operation.current = undefined;
    current.current.active = false;
    current.current.layout = [];
    current.current.selected = undefined;
    current.current.playing = false;
    current.current.pending = 0;
    current.current.closePending = false;
    current.current.closing = false;
    current.current.recoveryRequired = false;
    recoverySequence.current = 0;
    forget(pendingOperations.current);
    replaced.current.clear();
    setPending(0);
    setClosePending(false);
    setActive(false);
    setError(undefined);
    setLayout([]);
    tell([]);
    setSelected(undefined);
    setArenaPlaying(false);
    setRecoveryRequired(false);
    return () => {
      current.current.generation += 1;
      current.current.active = false;
      current.current.closing = false;
      forget(pendingOperations.current);
    };
  }, [session, frame]);
  useEffect(() => {
    setPlayMode(playing && !menuOpen);
    return () => setPlayMode(false);
  }, [playing, menuOpen]);
  useEffect(
    () =>
      frame?.onArenaError?.((failure) => {
        const state = current.current;
        if (state.frame !== frame || !failure.operationId) return;
        const before = replaced.current.get(failure.operationId);
        if (before) {
          takeBack(before, failure.message);
          return;
        }
        const pendingOperation = pendingOperations.current.get(failure.operationId);
        const tracked = pendingOperation?.phase === failure.phase;
        if (tracked) {
          if (pendingOperation?.timer) clearTimeout(pendingOperation.timer);
          pendingOperations.current.delete(failure.operationId);
          updateClosePending();
          if (operation.current?.id === failure.operationId) operation.current = undefined;
          else if (operation.current?.beforeClose?.id === failure.operationId) delete operation.current.beforeClose;
          if (failure.phase === 'reset') {
            if (pendingOperation?.timedOut) return;
            if (pendingOperation?.session !== state.arenaSession) {
              pushToast('Could not reset the arena. Try again.');
              return;
            }
            const message = 'Could not reset the arena. Try again.';
            setError(message);
            if (!state.active || state.playing) pushToast(message);
            return;
          }
          if (failure.phase === 'close') {
            if (!pendingOperation?.timedOut) failClose(pendingOperation!.sequence);
            return;
          }
        }
        const closingFailure =
          operation.current?.phase === 'close' &&
          failure.phase === operation.current.beforeClose?.phase &&
          failure.operationId === operation.current.beforeClose?.id &&
          !state.active;
        if (
          !closingFailure &&
          (failure.operationId !== operation.current?.id || failure.phase !== operation.current?.phase)
        )
          return;
        if (closingFailure) {
          delete operation.current!.beforeClose;
          const message = `Could not ${failure.phase === 'reset' ? 'reset' : 'update'} the arena. Try again.`;
          setError(message);
          pushToast(message);
          return;
        }
        operation.current = undefined;
        if (failure.phase === 'play') {
          if (!state.active || !state.playing) return;
          state.frame?.setMode('edit');
          state.playing = false;
          setArenaPlaying(false);
          setPlaying(false);
          setError('Could not start the arena. Try again.');
        } else if (failure.phase === 'edit' && state.active && !state.playing) {
          setError(UPDATE_FAILED);
        } else if (failure.phase === 'reset' && state.active && !state.playing) {
          setError('Could not reset the arena. Try again.');
        } else if (failure.phase === 'close' && !state.active) {
          const message = 'Could not close the arena. Try again.';
          setError(message);
          pushToast(message);
        }
      }),
    [frame, setPlaying],
  );
  useEffect(
    () =>
      frame?.onArenaApplied?.(({ phase, operationId }) => {
        const acknowledged = pendingOperations.current.get(operationId);
        if (current.current.frame !== frame || acknowledged?.phase !== phase) return;
        if (phase === 'reset') {
          if (acknowledged.timer) clearTimeout(acknowledged.timer);
          pendingOperations.current.delete(operationId);
          if (operation.current?.id === operationId) {
            operation.current = undefined;
            if (acknowledged.timedOut) setError((message) => (message === RESET_TIMED_OUT ? undefined : message));
          } else if (operation.current?.beforeClose?.id === operationId) delete operation.current.beforeClose;
        } else {
          for (const id of pendingOperations.current.keys()) {
            const entry = pendingOperations.current.get(id);
            if (entry?.timer) clearTimeout(entry.timer);
            pendingOperations.current.delete(id);
            if (id === operationId) break;
          }
          updateClosePending();
          if (operation.current?.id === operationId) operation.current = undefined;
          if (acknowledged.session === current.current.arenaSession)
            setError((message) => (message === RESET_TIMED_OUT ? undefined : message));
          if (current.current.recoveryRequired && acknowledged.sequence >= recoverySequence.current) {
            current.current.recoveryRequired = false;
            recoverySequence.current = 0;
            setRecoveryRequired(false);
            setError(undefined);
            if (acknowledged.session === current.current.arenaSession) {
              current.current.active = false;
              current.current.selected = undefined;
              setActive(false);
              setSelected(undefined);
            }
          }
        }
      }),
    [frame],
  );
  useEffect(
    () =>
      frame?.onArenaInterrupted?.(({ recovered }) => {
        const state = current.current;
        if (state.frame !== frame) return;
        state.generation += 1;
        state.pending = 0;
        state.closing = false;
        state.active = !recovered;
        state.playing = false;
        state.selected = undefined;
        state.recoveryRequired = !recovered;
        recoverySequence.current = recovered ? 0 : ++operationSequence.current;
        if (recovered) {
          forget(pendingOperations.current);
          updateClosePending();
          operation.current = undefined;
        }
        state.frame?.setMode('edit');
        setPending(0);
        setActive(!recovered);
        setArenaPlaying(false);
        setSelected(undefined);
        setPlaying(false);
        setRecoveryRequired(!recovered);
        const message = recovered ? 'Arena playtests are unavailable in multiplayer rooms.' : CLOSE_FAILED;
        setError(recovered ? undefined : message);
        pushToast(message);
      }),
    [frame, setPlaying],
  );
  const played = () => current.current.tested ?? current.current.layout;
  const send = (phase: 'edit' | 'play' | 'reset' | 'close', next: ArenaPlacement[]) => {
    const previous = operation.current;
    if (phase === 'edit') current.current.tested = undefined;
    const id = current.current.frame?.editorArena?.({
      ...{ phase, layout: structuredClone(next) },
      ...(phase === 'play' ? sent() : {}),
    });
    if (id && phase === 'edit' && next !== current.current.layout) {
      replaced.current.set(id, current.current.layout);
      if (replaced.current.size > 64) replaced.current.delete(replaced.current.keys().next().value!);
    }
    if (id && (phase === 'reset' || phase === 'close')) {
      const entry: PendingOperation = {
        phase,
        session: current.current.arenaSession,
        sequence: ++operationSequence.current,
      };
      entry.timer = setTimeout(() => {
        if (pendingOperations.current.get(id) !== entry) return;
        entry.timer = undefined;
        entry.timedOut = true;
        if (phase === 'close') {
          updateClosePending();
          failClose(entry.sequence);
        } else if (operation.current?.id === id && !current.current.recoveryRequired) {
          setError(RESET_TIMED_OUT);
        }
      }, ARENA_ACK_TIMEOUT_MS);
      pendingOperations.current.set(id, entry);
      if (phase === 'close') updateClosePending();
      if (pendingOperations.current.size > 64) {
        const oldest = pendingOperations.current.keys().next().value!;
        const removed = pendingOperations.current.get(oldest);
        if (removed?.timer) clearTimeout(removed.timer);
        pendingOperations.current.delete(oldest);
        updateClosePending();
        if (removed?.phase === 'close' && !removed.timedOut) failClose(removed.sequence);
      }
    }
    operation.current = id
      ? {
          id,
          phase,
          ...(phase === 'close' && previous && (previous.phase === 'edit' || previous.phase === 'reset')
            ? { beforeClose: { id: previous.id, phase: previous.phase } }
            : {}),
        }
      : undefined;
  };
  /** The game refused a change after it was made: say why, and go back to the layout before it, here and in the game. */
  const takeBack = (before: ArenaPlacement[], reason: string) => {
    const state = current.current;
    // Changes sent after it were built on it.
    replaced.current.clear();
    state.layout = before;
    setLayout(before);
    tell(before);
    // An error a game throws arrives with its class in front of the words.
    pushToast(reason.replace(/^\w*Error: /u, '') || UPDATE_FAILED);
    if (state.active && !state.playing && !state.recoveryRequired) send('edit', before);
  };
  const reportPlacementError = (message: string) => {
    setError(message);
    if (current.current.closing) pushToast(message);
  };
  const commit = (next: ArenaPlacement[]) => {
    if (tooLongForBridge(next)) {
      reportPlacementError('The arena is full. Remove an enemy before placing another.');
      return false;
    }
    try {
      send('edit', next);
      const before = current.current.layout;
      current.current.layout = next;
      setLayout(next);
      if (!sameThings(next, before)) tell(next, before);
      if (!current.current.recoveryRequired) setError(undefined);
      return true;
    } catch {
      reportPlacementError(UPDATE_FAILED);
      return false;
    }
  };
  /** Gets the arena on screen for editing; the change to its layout is the caller's to send. */
  const enter = () => {
    const state = current.current;
    if (!available || !state.frame || state.playing || isHeld()) return false;
    state.closing = false;
    if (state.active) return true;
    state.arenaSession += 1;
    state.frame.setMode('edit');
    setPlaying(false);
    state.active = true;
    setActive(true);
    return true;
  };
  const edit: ArenaControls['edit'] = (change) => enter() && commit(change(current.current.layout));
  const resetArena = () => {
    if (!current.current.frame || current.current.pending > 0 || isHeld()) return;
    current.current.generation += 1;
    if (!current.current.recoveryRequired) setError(undefined);
    current.current.frame.setMode('edit');
    send('reset', played());
    current.current.playing = false;
    setArenaPlaying(false);
    setPlaying(false);
  };
  /** Another fight in place of the one that runs. It starts from edit mode only. */
  const fight = (next: ArenaPlacement[], first?: 'reset') => {
    const state = current.current;
    if (!state.playing || !state.frame || state.pending || isHeld()) return;
    state.frame.setMode('edit');
    if (first) send(first, next);
    send('play', next);
    state.frame.setMode('play');
  };
  resetRef.current = resetArena;
  usePadReset(playing && !menuOpen, resetRef);
  const controls: ArenaControls = {
    active,
    selected: selected?.id,
    ...{ layout, played },
    playing,
    pending: pending + (closePending ? 1 : 0),
    available: available && !closePending,
    focusSuspended: menuOpen,
    recoveryRequired,
    tests,
    error,
    open() {
      if (current.current.active || !enter()) return;
      setError(undefined);
      send('edit', current.current.layout);
    },
    select(enemy, asset) {
      if (!enter()) return;
      const state = current.current;
      state.selected = { ...enemy, asset };
      setSelected(state.selected);
      setError(undefined);
      send('edit', state.layout);
    },
    disarm() {
      current.current.selected = undefined;
      setSelected(undefined);
    },
    edit,
    watch,
    remove: (id) => void edit((layout) => layout.filter((entry) => entry.id !== id)),
    play(orRun) {
      const state = current.current;
      if (!available || !state.frame || state.playing || state.pending || isHeld()) return;
      if (orRun && !played().length) return controls.leave();
      state.generation += 1;
      setError(undefined);
      send('play', played());
      state.playing = true;
      setArenaPlaying(true);
      setPlaying(true);
      state.frame.setMode('play');
      state.frame.focusGame?.();
    },
    test(layout) {
      if (current.current.pending || !enter()) return;
      current.current.tested = layout;
      controls.play();
    },
    reset: resetArena,
    clear: () =>
      current.current.playing ? fight([]) : void edit((layout) => layout.filter((entry) => thingOf(entry).locked)),
    again: () => fight(played(), 'reset'),
    leave: () => void [controls.close(), setPlaying(true)],
    stop: (stay) => (stay && playing && !current.current.tested ? resetArena() : controls.close()),
    close(cancelPending = false) {
      if (!current.current.active && !current.current.closing) return;
      if (current.current.pending > 0 && !cancelPending) {
        current.current.closing = true;
        current.current.selected = undefined;
        setSelected(undefined);
        return;
      }
      current.current.generation += 1;
      current.current.pending = 0;
      current.current.closing = false;
      setPending(0);
      if (current.current.playing) {
        current.current.frame?.setMode('edit');
        send('reset', played());
        setPlaying(false);
      }
      send('close', current.current.layout);
      current.current.active = false;
      current.current.playing = false;
      current.current.selected = undefined;
      setActive(false);
      setArenaPlaying(false);
      setSelected(undefined);
    },
    async place(point) {
      const state = current.current;
      const enemy = state.selected;
      const activeFrame = state.frame;
      const generation = state.generation;
      if (!available || menuOpen || !enemy || !activeFrame || state.playing || isHeld() || state.layout.length >= 500)
        return;
      current.current.pending += 1;
      setPending(current.current.pending);
      return activeFrame
        .project(point.x, point.y, enemy.asset ?? enemy.id)
        .then((position) => {
          if (
            current.current.generation !== generation ||
            current.current.frame !== activeFrame ||
            current.current.layout.length >= 500 ||
            current.current.playing ||
            isHeld()
          )
            return;
          if (!position) {
            reportPlacementError('Could not place the enemy. Try again.');
            return;
          }
          const placed = newThing(enemy, position);
          return commit([...current.current.layout, placed]) ? placed.id : undefined;
        })
        .catch(() => {
          if (current.current.generation === generation) reportPlacementError('Could not place the enemy. Try again.');
          return undefined;
        })
        .finally(() => {
          if (current.current.generation !== generation) return;
          current.current.pending -= 1;
          setPending(current.current.pending);
          if (current.current.pending === 0 && current.current.closing) {
            current.current.closing = false;
            send('close', current.current.layout);
            current.current.active = false;
            setActive(false);
          }
        });
    },
  };
  return controls;
}

export function ArenaSurface({ arena }: { arena: ArenaControls }) {
  return (
    <FocusZone id={EDITOR_FOCUS_ZONES.canvas} className="editor-canvas-overlay" focusable={!arena.focusSuspended}>
      <ArenaPlacementSurface arena={arena} />
    </FocusZone>
  );
}

function ArenaPlacementSurface({ arena }: { arena: ArenaControls }) {
  const { ref } = useFocusable({ focusable: !arena.focusSuspended });
  const [cursor, setCursor] = useState({ x: 0.5, y: 0.5 });
  const [focused, setFocused] = useState(false);
  return (
    <div
      ref={ref}
      className="editor-canvas-surface"
      aria-label="Arena placement"
      role="application"
      tabIndex={arena.focusSuspended ? -1 : 0}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onKeyDown={(event) => {
        const moved = stepCursor(cursor, event.key);
        if (moved) {
          event.preventDefault();
          event.stopPropagation();
          setCursor(moved);
        } else if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          event.stopPropagation();
          void arena.place(cursor);
        }
      }}
      onClick={(event) =>
        void arena.place(normalizeFramePoint(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect()))
      }
    >
      {focused ? (
        <div
          className="placement-ghost"
          aria-hidden="true"
          style={{ left: `${cursor.x * 100}%`, top: `${cursor.y * 100}%` }}
        >
          +
        </div>
      ) : null}
    </div>
  );
}
