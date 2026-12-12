import type { PlayerButton } from './input.js';
import type { InstalledGame } from './library.js';

export type MatchMode = 'online' | 'nearby';
type MatchChoice = 'solo' | MatchMode;

export interface MatchOption {
  /** An omitted option means that the pack or this Player has no such mode. */
  unavailable?: string;
}

export interface MatchRoom {
  id: string;
  name: string;
  detail?: string;
  occupied: number;
  capacity: number;
  role?: 'maker' | 'player' | 'admin';
}

export interface MatchSeat {
  name: string;
  ready: boolean;
  local?: boolean;
}

export type MatchSnapshot =
  | {
      kind: 'rooms';
      rooms: readonly MatchRoom[];
      canHost: boolean;
      manual?: 'code' | 'address';
      wifiName?: string;
      notice?: string;
    }
  | {
      kind: 'waiting';
      code?: string;
      seats: readonly (MatchSeat | null)[];
      canReady: boolean;
      canStart: boolean;
      notice?: string;
    }
  | { kind: 'recovery'; notice: string; canReconnect: boolean; canForfeit: boolean }
  | { kind: 'result'; notice: string };

export type MatchCommand =
  | { kind: 'host' }
  | { kind: 'join'; roomId: string }
  | { kind: 'manual'; entry: 'code' | 'address' }
  | { kind: 'ready'; value: boolean }
  | { kind: 'start' }
  | { kind: 'reconnect' }
  | { kind: 'forfeit' };

/** Trusted Player UI adapter. The room client owns connections, grants, compatibility, and text entry. */
export interface PlayerMatchSession {
  snapshot(): MatchSnapshot;
  subscribe(listener: () => void): () => void;
  send(command: MatchCommand): void;
  leave(): void;
}

export interface PlayerMatchService {
  options(game: InstalledGame): Partial<Record<MatchMode, MatchOption>>;
  open(game: InstalledGame, mode: MatchMode): PlayerMatchSession;
}

export interface MatchRow {
  id: string;
  label: string;
  icon: 'host' | 'manual' | 'room' | 'reconnect' | 'leave';
  detail?: string;
  seats?: string;
  role?: MatchRoom['role'];
  command?: MatchCommand;
  disabled?: boolean;
}

export type PlayerMatchView =
  | {
      kind: 'choices';
      game: string;
      focus: number;
      choices: readonly { id: MatchChoice; label: string; unavailable?: string }[];
      notice?: string;
    }
  | {
      kind: 'rooms';
      title: string;
      label: string;
      mode: MatchMode;
      rows: readonly MatchRow[];
      focus: number;
      notice?: string;
    }
  | {
      kind: 'waiting';
      title: string;
      code?: string;
      seats: readonly (MatchSeat | null)[];
      confirm: string;
      notice?: string;
    }
  | { kind: 'recovery' | 'result'; title: string; notice: string; rows: readonly MatchRow[]; focus: number };

const labels = { solo: 'Play', online: 'Play online', nearby: 'Play nearby' } as const;
type Choices = Extract<PlayerMatchView, { kind: 'choices' }>['choices'];

export function matchHint(view: PlayerMatchView | undefined): string | undefined {
  if (!view) return;
  if (view.kind === 'choices') return view.choices[view.focus]?.unavailable ? '' : view.choices[view.focus]?.label;
  if (view.kind === 'waiting') return view.confirm || 'Start';
  if (view.kind === 'result') return 'Return';
  const row = view.rows[view.focus];
  if (!row || row.disabled) return '';
  return row.icon === 'room' ? 'Join' : row.icon === 'host' ? 'Host' : row.icon === 'manual' ? 'Enter' : row.label;
}

function matchRows(snapshot: MatchSnapshot): MatchRow[] {
  if (snapshot.kind === 'rooms') {
    const rows: MatchRow[] = [];
    if (snapshot.canHost) rows.push({ id: 'host', label: 'Host a match', icon: 'host', command: { kind: 'host' } });
    if (snapshot.manual) {
      rows.push({
        id: 'manual',
        label: snapshot.manual === 'code' ? 'Enter a room code' : 'Enter an address',
        icon: 'manual',
        command: { kind: 'manual', entry: snapshot.manual },
      });
    }
    for (const room of snapshot.rooms) {
      rows.push({
        id: `room:${room.id}`,
        label: room.name,
        icon: 'room',
        detail: room.detail,
        seats: `${room.occupied}/${room.capacity}`,
        role: room.role,
        command: { kind: 'join', roomId: room.id },
        disabled: room.occupied >= room.capacity,
      });
    }
    return rows;
  }
  if (snapshot.kind === 'recovery') {
    return [
      ...(snapshot.canReconnect
        ? [{ id: 'reconnect', label: 'Reconnect', icon: 'reconnect', command: { kind: 'reconnect' } } as const]
        : []),
      ...(snapshot.canForfeit
        ? [{ id: 'forfeit', label: 'Forfeit', icon: 'leave', command: { kind: 'forfeit' } } as const]
        : []),
    ];
  }
  return [];
}

export function createPlayerMatchFlow(service: PlayerMatchService, changed: () => void) {
  let selection: { game: InstalledGame; choices: Choices; focus: number; solo: () => void } | undefined;
  let active: { mode: MatchMode; session: PlayerMatchSession; unsubscribe: () => void } | undefined;
  let rowId: string | undefined;
  let notice: string | undefined;

  function selectedRow(rows: readonly MatchRow[]) {
    return Math.max(
      0,
      rows.findIndex(({ id }) => id === rowId),
    );
  }

  function leave(returnToChoices: boolean) {
    const previous = active;
    active = undefined;
    rowId = undefined;
    notice = undefined;
    if (!returnToChoices) selection = undefined;
    try {
      previous?.unsubscribe();
    } finally {
      try {
        previous?.session.leave();
      } finally {
        changed();
      }
    }
  }

  function open(game: InstalledGame, mode: MatchMode) {
    const option = service.options(game)[mode];
    if (!option || option.unavailable) {
      notice = option?.unavailable ?? `${labels[mode]} is unavailable.`;
      return;
    }
    const session = service.open(game, mode);
    const current = { mode, session, unsubscribe: () => {} };
    active = current;
    try {
      current.unsubscribe = session.subscribe(() => {
        if (active === current) changed();
      });
    } catch (error) {
      leave(true);
      throw error;
    }
    rowId = undefined;
  }

  function show(): PlayerMatchView | undefined {
    if (!selection) return;
    const { game, focus, choices } = selection;
    if (!active) {
      return { kind: 'choices', game: game.slug, focus, choices, notice: notice ?? choices[focus]?.unavailable };
    }
    const snapshot = active.session.snapshot();
    if (snapshot.kind === 'waiting') {
      const confirm = snapshot.canStart
        ? 'Start'
        : snapshot.canReady
          ? snapshot.seats.some((seat) => seat?.local && seat.ready)
            ? 'Not ready'
            : 'Ready'
          : '';
      return { ...snapshot, title: game.title, confirm, notice: notice ?? snapshot.notice };
    }
    const rows = matchRows(snapshot);
    const selected = selectedRow(rows);
    if (snapshot.kind === 'rooms') {
      const mode = active.mode;
      return {
        kind: 'rooms',
        title: labels[mode],
        label: mode === 'nearby' ? `Wi-Fi${snapshot.wifiName ? ` · ${snapshot.wifiName}` : ''}` : 'Open rooms',
        mode,
        rows,
        focus: selected,
        notice: notice ?? snapshot.notice ?? (snapshot.rooms.length ? undefined : 'No matches found.'),
      };
    }
    return { kind: snapshot.kind, title: game.title, notice: notice ?? snapshot.notice, rows, focus: selected };
  }

  return {
    isOpen: () => selection !== undefined,
    choose(game: InstalledGame, solo: () => void): boolean {
      const options = service.options(game);
      if (!options.online && !options.nearby) return false;
      const choices: Choices = [
        { id: 'solo', label: labels.solo },
        {
          id: 'online',
          label: labels.online,
          unavailable:
            options.online?.unavailable ?? (!options.online ? 'Online play is unavailable for this game.' : undefined),
        },
        {
          id: 'nearby',
          label: labels.nearby,
          unavailable:
            options.nearby?.unavailable ?? (!options.nearby ? 'Nearby play is unavailable for this game.' : undefined),
        },
      ];
      selection = { game, choices, focus: 0, solo };
      notice = undefined;
      changed();
      return true;
    },
    view: show,
    press(button: PlayerButton): boolean {
      if (!selection) return false;
      notice = undefined;
      try {
        if (!active) {
          if (button === 'up' || button === 'down') {
            leave(false);
            return false;
          }
          if (button === 'back') leave(false);
          if (button === 'left' || button === 'right') {
            selection.focus = Math.max(
              0,
              Math.min(selection.choices.length - 1, selection.focus + (button === 'left' ? -1 : 1)),
            );
          }
          if (button === 'confirm') {
            const choice = selection.choices[selection.focus]!;
            if (!choice.unavailable) {
              if (choice.id === 'solo') {
                const solo = selection.solo;
                leave(false);
                solo();
              } else open(selection.game, choice.id);
            }
          }
        } else {
          const { session } = active;
          const snapshot = session.snapshot();
          if (button === 'back') leave(snapshot.kind === 'rooms' || snapshot.kind === 'waiting');
          else if (snapshot.kind === 'result' && button === 'confirm') leave(false);
          else if (snapshot.kind === 'waiting') {
            if ((button === 'start' || button === 'confirm') && snapshot.canStart) session.send({ kind: 'start' });
            else if (button === 'confirm' && snapshot.canReady) {
              const ready = snapshot.seats.some((seat) => seat?.local && seat.ready);
              session.send({ kind: 'ready', value: !ready });
            }
          } else {
            const rows = matchRows(snapshot);
            const focus = selectedRow(rows);
            if (button === 'up' || button === 'down') {
              rowId = rows[Math.max(0, Math.min(rows.length - 1, focus + (button === 'up' ? -1 : 1)))]?.id;
            }
            if (button === 'confirm') {
              const row = rows[focus];
              if (row?.command && !row.disabled) session.send(row.command);
            }
          }
        }
      } catch {
        notice = 'Could not complete that match action.';
      }
      changed();
      return true;
    },
  };
}
