/** One sample of the game's own state: the shell's replay keyframe (`__ogmHost.game.captureReplay`). */
export type StateSample = { tick: number; state: unknown };

/**
 * State fields the input changed that no idle sample changed, and the game ticks each side covered. `still`: no field
 * changed between the idle samples either, as with a game that reports its save as its state.
 */
export type StateInputChange = { novel: string[]; idleTicks: number; inputTicks: number; still?: true };

function stateLeaves(value: unknown, path: string, out: Map<string, string>): Map<string, string> {
  if (value !== null && typeof value === 'object')
    for (const [key, child] of Object.entries(value)) stateLeaves(child, path ? `${path}.${key}` : key, out);
  else out.set(path, JSON.stringify(value));
  return out;
}

function changedLeaves(a: unknown, b: unknown): string[] {
  const [left, right] = [stateLeaves(a, '', new Map()), stateLeaves(b, '', new Map())];
  return [...new Set([...left.keys(), ...right.keys()])].filter((path) => left.get(path) !== right.get(path));
}

/** An imported game reports no state, or its save as one string: neither says whether the player moved. */
const namesFields = (state: unknown) => [...stateLeaves(state, '', new Map()).keys()].some(Boolean);

/**
 * Which state fields one input changed that the game never changed by itself. A frame diff cannot tell a puzzle piece
 * shifting one column from the same piece dropping a row, or from a mascot's idle animation beside a small board
 * (Blobs in landscape, #2143); the game's state can: a drop changes the piece's row in the idle samples too, the key
 * changes its column. `idle` runs oldest first and ends with the sample taken just before the input. Null leaves the
 * verdict to the picture alone: too few idle samples, or a state that names nothing.
 */
export function stateInputChange(idle: readonly StateSample[], after: StateSample): StateInputChange | null {
  const before = idle.at(-1);
  if (!before || idle.length < 2 || !namesFields(after.state)) return null;
  const seen = new Set<string>();
  for (let index = 1; index < idle.length; index += 1)
    for (const path of changedLeaves(idle[index - 1]!.state, idle[index]!.state)) seen.add(path);
  return {
    novel: changedLeaves(before.state, after.state).filter((path) => !seen.has(path)),
    idleTicks: before.tick - idle[0]!.tick,
    inputTicks: after.tick - before.tick,
    ...(seen.size ? {} : { still: true as const }),
  };
}

/**
 * Tells over several presses whether a game's state answers them. One press proves nothing: a piece can land in that
 * moment. A field has to change with two presses, and with more presses than quiet spells: a new piece starts in the
 * middle again, so the column that the player moves changes by itself now and then.
 */
export class StateAnswers {
  readonly #pressed = new Map<string, number>();
  readonly #quiet = new Map<string, number>();

  /** The samples before a press and the one after it. True once a field has answered. */
  add(idle: readonly StateSample[], after: StateSample): boolean {
    const count = (counts: Map<string, number>, fields: Iterable<string>) => {
      for (const field of fields) counts.set(field, (counts.get(field) ?? 0) + 1);
    };
    const quiet = idle.slice(1).flatMap((sample, index) => changedLeaves(idle[index]!.state, sample.state));
    count(this.#quiet, new Set(quiet));
    count(this.#pressed, stateInputChange(idle, after)?.novel ?? []);
    return [...this.#pressed].some(([field, times]) => times > 1 && times > (this.#quiet.get(field) ?? 0));
  }
}
