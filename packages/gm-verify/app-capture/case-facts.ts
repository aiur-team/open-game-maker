/** What a part that ran out of time was waiting for (#4902): whether the game was slow, hung, or never answered a press. */
import { writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { basename } from 'node:path';
import type { Page } from 'playwright';
import type { StateSample } from '../src/qa/play-state';

const TRYING = /^trying "(.+)" in play$/u;
const ROUND = /^starting the (?:game|next round)$/u;
/** A page that says nothing for so long hangs. */
const SILENT_MS = 3_000;

type Answer = { at: number; tick: number; state: unknown };
/** By page, as only the game's state knows when it answered and only the case knows that it ran out of time. */
const answers = new WeakMap<Page, Answer>();
export const noteAnswer = (page: Page, { tick, state }: StateSample): void =>
  void answers.set(page, { at: Date.now(), tick, state });

/** Runs in every frame of the page: counts the pictures it draws. */
export function countFrames(): void {
  const counted = { frames: 0, from: performance.now() };
  (window as unknown as { __ogmDrawn: typeof counted }).__ogmDrawn = counted;
  const next = () => {
    counted.frames += 1;
    requestAnimationFrame(next);
  };
  requestAnimationFrame(next);
}

/** Pictures a second since the page was opened, in its slowest frame that draws; undefined when one does not answer. */
async function frameRate(page: Page): Promise<number | undefined> {
  const read = (frame: ReturnType<Page['frames']>[number]) =>
    frame
      .evaluate(() => {
        const drawn = (window as unknown as { __ogmDrawn?: { frames: number; from: number } }).__ogmDrawn;
        return drawn && (drawn.frames * 1_000) / Math.max(1, performance.now() - drawn.from);
      })
      /* Gone meanwhile. */
      .catch(() => undefined);
  let timer: NodeJS.Timeout | undefined;
  const silent = new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), SILENT_MS)));
  const rates = await Promise.race([Promise.all(page.frames().map(read)), silent]);
  clearTimeout(timer);
  const known = rates?.filter((rate) => !!rate) as number[] | undefined;
  return known?.length ? Math.min(...known) : undefined;
}

export type LateFacts = {
  /** Undefined: the page did not answer. */
  framesPerSecond?: number;
  lastAnswer?: { secondsAgo: number; tick: number; state: string };
  lastControl?: { name: string; tries: number };
  rounds: number;
  load: number;
  picture?: string;
};

/** Listens to what a case says it is doing. */
export class CaseFacts {
  #rounds = 0;
  #control?: string;
  readonly #tries = new Map<string, number>();

  note(doing: string): void {
    if (ROUND.test(doing)) this.#rounds += 1;
    const control = TRYING.exec(doing)?.[1];
    if (!control) return;
    this.#control = control;
    this.#tries.set(control, (this.#tries.get(control) ?? 0) + 1);
  }

  async late(page?: Page, picture?: string): Promise<LateFacts> {
    const answer = page && answers.get(page);
    const rate = page && (await frameRate(page));
    return {
      ...(rate === undefined ? {} : { framesPerSecond: Math.round(rate * 10) / 10 }),
      ...(answer && {
        lastAnswer: {
          secondsAgo: Math.round((Date.now() - answer.at) / 1_000),
          tick: answer.tick,
          state: (JSON.stringify(answer.state) ?? '').slice(0, 2_000),
        },
      }),
      ...(this.#control && { lastControl: { name: this.#control, tries: this.#tries.get(this.#control)! } }),
      rounds: this.#rounds,
      load: Math.round(loadavg()[0]! * 10) / 10,
      ...(picture && { picture }),
    };
  }

  /** Keeps a picture and the facts as `<file>.png` and `<file>.json`, and answers them in words. */
  async keep(file: string, timeout: number, page?: Page): Promise<string> {
    const taken = await page?.screenshot({ path: `${file}.png`, scale: 'css', timeout }).catch(() => undefined);
    const late = await this.late(page, taken && basename(`${file}.png`));
    writeFileSync(`${file}.json`, JSON.stringify(late, null, 2));
    return inWords(late);
  }
}

/** The same in words, for the reason of the part. */
export function inWords({ framesPerSecond, lastAnswer, lastControl, rounds }: LateFacts): string {
  return [
    framesPerSecond === undefined ? 'the page did not answer' : `${framesPerSecond} frames a second`,
    lastAnswer ? `last answer ${lastAnswer.secondsAgo} s before, at tick ${lastAnswer.tick}` : 'the game gave no state',
    lastControl ? `last control "${lastControl.name}", tried ${lastControl.tries} times` : 'no control tried',
    `${rounds} ${rounds === 1 ? 'round' : 'rounds'} begun`,
  ].join(', ');
}
