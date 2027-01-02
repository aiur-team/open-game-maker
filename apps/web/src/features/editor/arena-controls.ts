import type { ArenaPlacement, GameManifest } from '@ogm/contracts/browser';
import type { TestValues } from './test-values';

export type Enemy = NonNullable<NonNullable<GameManifest['editorPanels']>[number]['arena']>['enemies'][number];

/** Told of the layout after each change to it, with the one before; without one where the layout went back by itself. */
export type ArenaListener = (layout: ArenaPlacement[], before?: ArenaPlacement[]) => void;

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
  /** The game shows its things so while one is in hand. The layout stays as it is, and so do its steps. */
  preview(change: (entry: ArenaPlacement) => ArenaPlacement): void;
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
