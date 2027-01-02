import type { ArenaPlacement, ArenaUpdate, HostApi } from '@ogm/contracts';

import { createAnalytics, type AttemptOutcome } from '../analytics.js';

export interface TestRunParts {
  /** Puts everything where the creator placed it, standing still. The layout is a copy: change it freely. */
  setUp(layout: ArenaPlacement[]): void;
  /** Sets it going, after `setUp`, when something is placed. Leave it out when nothing has to happen. */
  start?(): void;
  /** Takes it all away again. The SDK then restores the player's own run. */
  clear(): void;
}

export interface TestRun {
  /** The hook of the game instance: `editorArena: run.editorArena`. */
  editorArena(this: void, update: ArenaUpdate): void;
  /** A try is going on: what was placed may act. */
  readonly running: boolean;
  /** The try is decided; `by` names what decided it. Does nothing when no try is going on. */
  end(this: void, outcome: 'complete' | 'fail', by?: string): void;
  /** The next try, from the layout as placed. Does nothing unless the creator pressed Play. */
  again(this: void): void;
}

/** The phases of the editor's arena, and the tries the chat counts: place, play, lose, again, close. */
export function testRun(host: Pick<HostApi, 'events'>, { setUp, start, clear }: TestRunParts): TestRun {
  const attempts = createAnalytics(host);
  let layout: ArenaPlacement[] = [];
  let isPlayed = false;
  let isRunning = false;

  const finish = (outcome: AttemptOutcome, by?: string) => {
    if (!isRunning) return;
    isRunning = false;
    attempts.attemptEnd('arena', outcome, by);
  };
  const place = () => setUp(structuredClone(layout));
  const play = () => {
    place();
    if (!layout.length) return;
    isRunning = true;
    attempts.attemptStart('arena');
    start?.();
  };

  return {
    editorArena({ phase, layout: next }) {
      finish('quit');
      isPlayed = phase === 'play';
      layout = phase === 'close' ? [] : next;
      if (phase === 'play') play();
      else if (phase === 'close') clear();
      else place();
    },
    get running() {
      return isRunning;
    },
    end: finish,
    again() {
      if (!isPlayed) return;
      finish('quit');
      play();
    },
  };
}
