import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { BRIDGE_MAX_BYTES, type ArenaPlacement, type GameManifest } from '@ogm/contracts/browser';
import { GlassButton } from '../../components/glass';
import { GlassDevControlGroup } from '../../components/glass/GlassDevPanel';
import { FocusZone, useFocusable } from '../../lib/input';
import { setPlayMode } from '../../lib/input/gamepad';
import { pushToast } from '../../lib/notify/slice';
import { usePadReset } from './arena-pad-reset';
import { normalizeFramePoint } from './canvas';
import { EDITOR_FOCUS_ZONES } from './focus';
import type { GameFrameController } from './frame';

type Enemy = NonNullable<NonNullable<GameManifest['editorPanels']>[number]['arena']>['enemies'][number];

const CLOSE_FAILED = 'Could not close the arena. Saving is paused. Use Retry arena close.';
const RESET_TIMED_OUT = 'Arena reset timed out. Select Reset to try again.';
const ARENA_ACK_TIMEOUT_MS = 5_000;

export type ArenaControls = {
  active: boolean;
  selected?: string;
  layout: ArenaPlacement[];
  playing: boolean;
  pending: number;
  available: boolean;
  focusSuspended?: boolean;
  recoveryRequired: boolean;
  error?: string;
  select(enemy: Enemy): void;
  remove(id: string): void;
  /** Move a placed thing or replace its data. The game takes the changed layout at once. */
  update(id: string, change: Partial<Pick<ArenaPlacement, 'position' | 'data'>>): void;
  play(): void;
  /** Play this layout instead of the placed one, which is kept. Play repeats it until the placed one changes. */
  test(layout: ArenaPlacement[]): void;
  reset(): void;
  close(cancelPending?: boolean): void;
  place(point: { x: number; y: number }): void;
};

/** A reset or close the game has not answered yet. */
type PendingOperation = {
  phase: 'reset' | 'close';
  session: number;
  sequence: number;
  timer?: ReturnType<typeof setTimeout>;
  timedOut?: boolean;
};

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
  const [selected, setSelected] = useState<Enemy>();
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
    for (const entry of pendingOperations.current.values()) if (entry.timer) clearTimeout(entry.timer);
    pendingOperations.current.clear();
    setPending(0);
    setClosePending(false);
    setActive(false);
    setError(undefined);
    setLayout([]);
    setSelected(undefined);
    setArenaPlaying(false);
    setRecoveryRequired(false);
    return () => {
      current.current.generation += 1;
      current.current.active = false;
      current.current.closing = false;
      for (const entry of pendingOperations.current.values()) if (entry.timer) clearTimeout(entry.timer);
      pendingOperations.current.clear();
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
          setError('Could not update the arena. Try again.');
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
          for (const entry of pendingOperations.current.values()) if (entry.timer) clearTimeout(entry.timer);
          pendingOperations.current.clear();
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
    const id = current.current.frame?.editorArena?.({ phase, layout: structuredClone(next) });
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
  const reportPlacementError = (message: string) => {
    setError(message);
    if (current.current.closing) pushToast(message);
  };
  const commit = (next: ArenaPlacement[]) => {
    // The bridge serializes the whole envelope; reserve both maximum identifier lengths.
    const envelope = {
      v: 1,
      id: 'x'.repeat(64),
      t: 'editor.arena',
      payload: { phase: 'reset', layout: next, operationId: 'x'.repeat(64) },
    };
    if (JSON.stringify(envelope).length > BRIDGE_MAX_BYTES) {
      reportPlacementError('The arena is full. Remove an enemy before placing another.');
      return;
    }
    try {
      send('edit', next);
      current.current.layout = next;
      setLayout(next);
      if (!current.current.recoveryRequired) setError(undefined);
    } catch {
      reportPlacementError('Could not update the arena. Try again.');
    }
  };
  /** Change what is placed, opening the arena for editing if it was closed. */
  const edit = (change: (layout: ArenaPlacement[]) => ArenaPlacement[]) => {
    const state = current.current;
    if (!available || !state.frame || state.playing || state.closePending || state.recoveryRequired) return;
    state.closing = false;
    if (!state.active) {
      state.arenaSession += 1;
      state.frame.setMode('edit');
      setPlaying(false);
      state.active = true;
      setActive(true);
    }
    commit(change(state.layout));
  };
  const resetArena = () => {
    if (
      !current.current.frame ||
      current.current.pending > 0 ||
      current.current.closePending ||
      current.current.recoveryRequired
    )
      return;
    current.current.generation += 1;
    if (!current.current.recoveryRequired) setError(undefined);
    current.current.frame.setMode('edit');
    send('reset', played());
    current.current.playing = false;
    setArenaPlaying(false);
    setPlaying(false);
  };
  resetRef.current = resetArena;
  usePadReset(playing && !menuOpen, resetRef);
  const controls: ArenaControls = {
    active,
    selected: selected?.id,
    layout,
    playing,
    pending: pending + (closePending ? 1 : 0),
    available: available && !closePending,
    focusSuspended: menuOpen,
    recoveryRequired,
    error,
    select(enemy) {
      const state = current.current;
      if (!available || !state.frame || state.playing || state.closePending || state.recoveryRequired) return;
      if (!state.active) state.arenaSession += 1;
      state.closing = false;
      state.frame.setMode('edit');
      setPlaying(false);
      state.active = true;
      setActive(true);
      state.selected = enemy;
      setSelected(enemy);
      if (!state.recoveryRequired) setError(undefined);
      send('edit', state.layout);
    },
    remove: (id) => edit((layout) => layout.filter((entry) => entry.id !== id)),
    update: (id, change) =>
      edit((layout) => layout.map((entry) => (entry.id === id ? { ...entry, ...change } : entry))),
    play() {
      if (
        !current.current.frame ||
        !available ||
        current.current.playing ||
        current.current.pending > 0 ||
        current.current.closePending ||
        current.current.recoveryRequired
      )
        return;
      current.current.generation += 1;
      setError(undefined);
      send('play', played());
      current.current.playing = true;
      setArenaPlaying(true);
      setPlaying(true);
      current.current.frame.setMode('play');
      current.current.frame.focusGame?.();
    },
    test(layout) {
      const state = current.current;
      if (!available || !state.frame || state.playing || state.closePending || state.recoveryRequired) return;
      if (state.pending > 0) return;
      if (!state.active) state.arenaSession += 1;
      state.active = true;
      setActive(true);
      state.tested = layout;
      state.frame.setMode('edit');
      controls.play();
    },
    reset: resetArena,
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
    place(point) {
      const state = current.current;
      const enemy = state.selected;
      const activeFrame = state.frame;
      const generation = state.generation;
      if (
        !available ||
        menuOpen ||
        !enemy ||
        !activeFrame ||
        state.playing ||
        state.closePending ||
        state.recoveryRequired ||
        state.layout.length >= 500
      )
        return;
      current.current.pending += 1;
      setPending(current.current.pending);
      void activeFrame
        .project(point.x, point.y, enemy.id)
        .then((position) => {
          if (
            current.current.generation !== generation ||
            current.current.frame !== activeFrame ||
            current.current.layout.length >= 500 ||
            current.current.playing ||
            current.current.closePending ||
            current.current.recoveryRequired
          )
            return;
          if (!position) {
            reportPlacementError('Could not place the enemy. Try again.');
            return;
          }
          commit([
            ...current.current.layout,
            {
              id: crypto.randomUUID(),
              enemy: enemy.id,
              position,
              ...(enemy.data === undefined ? {} : { data: structuredClone(enemy.data) }),
            },
          ]);
        })
        .catch(() => {
          if (current.current.generation === generation) reportPlacementError('Could not place the enemy. Try again.');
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

export function useArenaButtonFocus(focusable: boolean, forceFocus = false) {
  const { ref, focusSelf } = useFocusable({
    focusable,
    forceFocus,
    onEnterPress: () => {
      const button = ref.current as HTMLButtonElement | null;
      if (button && document.activeElement === button) button.click();
    },
  });
  return { ref, onFocus: () => focusable && focusSelf() };
}

function ArenaButton({ disabled, ...props }: ComponentProps<typeof GlassButton>) {
  const focus = useArenaButtonFocus(!disabled);
  return <GlassButton {...props} {...focus} disabled={disabled} />;
}

export function ArenaPanel({
  enemies,
  arena,
  disabled,
}: {
  enemies: readonly Enemy[];
  arena: ArenaControls;
  disabled: boolean;
}) {
  const resetDisabled = disabled || !arena.active || arena.pending > 0 || arena.recoveryRequired;
  const resetFocus = useArenaButtonFocus(!resetDisabled);
  const resetButton = resetFocus.ref;
  const wasPlaying = useRef(arena.playing);
  useEffect(() => {
    const button = resetButton.current;
    if (wasPlaying.current && !arena.playing && arena.active && button && !button.closest('[hidden], [inert]'))
      button.focus();
    wasPlaying.current = arena.playing;
  }, [arena.active, arena.playing, resetButton]);
  return (
    <>
      {arena.error ? <p role="alert">{arena.error}</p> : null}
      <GlassDevControlGroup label="Enemies">
        {enemies.map((enemy) => (
          <ArenaButton
            key={enemy.id}
            size="sm"
            disabled={disabled || !arena.available || arena.playing || arena.recoveryRequired}
            aria-pressed={arena.selected === enemy.id}
            onClick={() => arena.select(enemy)}
          >
            {enemy.label}
          </ArenaButton>
        ))}
      </GlassDevControlGroup>
      {arena.layout.map((entry) => (
        <ArenaButton
          key={entry.id}
          size="sm"
          disabled={disabled || !arena.available || arena.playing || arena.recoveryRequired}
          onClick={() => arena.remove(entry.id)}
        >
          Remove {enemies.find((enemy) => enemy.id === entry.enemy)?.label ?? entry.enemy} (
          {entry.position.map((n) => Number(n.toFixed(2))).join(', ')})
        </ArenaButton>
      ))}
      <GlassDevControlGroup label="Arena playtest" showLabel={false}>
        <ArenaButton
          size="sm"
          disabled={
            disabled ||
            !arena.available ||
            arena.playing ||
            !arena.active ||
            arena.pending > 0 ||
            arena.recoveryRequired
          }
          onClick={arena.play}
        >
          Play
        </ArenaButton>
        <GlassButton {...resetFocus} size="sm" disabled={resetDisabled} onClick={arena.reset}>
          Reset
        </GlassButton>
      </GlassDevControlGroup>
    </>
  );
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
        const directions: Record<string, [number, number]> = {
          ArrowLeft: [-1, 0],
          ArrowRight: [1, 0],
          ArrowUp: [0, -1],
          ArrowDown: [0, 1],
        };
        const direction = directions[event.key];
        if (direction) {
          event.preventDefault();
          event.stopPropagation();
          setCursor((point) => ({
            x: Math.min(1, Math.max(0, Math.round((point.x + direction[0] * 0.05) * 100) / 100)),
            y: Math.min(1, Math.max(0, Math.round((point.y + direction[1] * 0.05) * 100) / 100)),
          }));
        } else if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          event.stopPropagation();
          arena.place(cursor);
        }
      }}
      onClick={(event) =>
        arena.place(normalizeFramePoint(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect()))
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
