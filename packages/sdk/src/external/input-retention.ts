import type { ActionFrame, ActionValue, GameManifest } from '@ogm/contracts';

import type { ExternalInput } from './input.js';

type Actions = GameManifest['inputs']['actions'];

/** Preserve physical source state until each held action is released after a host pause. */
export function createInputRetention(options: {
  actions: Actions;
  input: ExternalInput;
  values: Map<number, Map<string, ActionValue>>;
  localPlayer(): number;
  isPaused(): boolean;
  zero(type: Actions[string]): ActionValue;
  same(a: ActionValue | undefined, b: ActionValue): boolean;
}) {
  const { actions, input, values, localPlayer, isPaused, zero, same } = options;
  const neutralWhilePaused = new Map<number, Set<string>>();
  const heldSources = new Map<number, Map<string, Set<string>>>();
  const releasedActions = new Map<number, Set<string>>();
  const setSource = (player: number, name: string, source: string, held: boolean) => {
    const actions = heldSources.get(player) ?? new Map<string, Set<string>>();
    const sources = actions.get(name) ?? new Set<string>();
    if (held) sources.add(source);
    else sources.delete(source);
    actions.set(name, sources);
    heldSources.set(player, actions);
  };
  const heldByAny = (player: number, name: string) => !!heldSources.get(player)?.get(name)?.size;
  const noteNeutral = (player: number, name: string, neutral: boolean) => {
    if (!input.retainReleasedUntilNeutral || !values.get(player)?.has(name)) return;
    const names = neutralWhilePaused.get(player) ?? new Set<string>();
    if (neutral) names.add(name);
    else names.delete(name);
    neutralWhilePaused.set(player, names);
  };
  const rearm = (player: number, name: string, type: Actions[string]) => {
    const neutral = zero(type);
    values.get(player)?.set(name, neutral);
    releasedActions.get(player)?.delete(name);
    input.bindings[name]?.(neutral, player);
  };
  return {
    retainReleased(): void {
      if (!input.retainReleasedUntilNeutral) return;
      for (const [player, samples] of values) {
        const released = releasedActions.get(player) ?? new Set<string>();
        for (const [name, sample] of samples) {
          const type = actions[name];
          if (type && !same(sample, zero(type))) released.add(name);
        }
        releasedActions.set(player, released);
      }
    },
    holdsReleased(player: number, name: string): boolean {
      return !!releasedActions.get(player)?.has(name) && heldByAny(player, name);
    },
    clearReleased(player: number, name: string): void {
      releasedActions.get(player)?.delete(name);
    },
    observeHost(frame: ActionFrame): void {
      if (!input.retainReleasedUntilNeutral) return;
      for (const [name, type] of Object.entries(actions)) {
        const neutral = zero(type);
        const sample = frame.actions[name] ?? neutral;
        const override = input.isNeutral?.(name, sample);
        const held =
          override !== undefined
            ? !override
            : type === 'button'
              ? sample === true || (typeof sample === 'number' && sample > 0.5)
              : !same(type === 'axis' && typeof sample === 'boolean' ? Number(sample) : sample, neutral);
        setSource(frame.playerIndex, name, `host:${frame.source}`, held);
        const neutralAcrossSources = !heldByAny(frame.playerIndex, name);
        if (isPaused()) noteNeutral(frame.playerIndex, name, neutralAcrossSources);
        // The input merger can coalesce a release and a fresh press within one tick.
        else if (neutralAcrossSources && releasedActions.get(frame.playerIndex)?.has(name))
          rearm(frame.playerIndex, name, type);
      }
    },
    observeKeyboardAction(name: string, held: boolean): void {
      if (!input.retainReleasedUntilNeutral || !Object.hasOwn(actions, name)) return;
      const player = localPlayer();
      setSource(player, name, 'local:keyboard', held);
      if (isPaused()) noteNeutral(player, name, !heldByAny(player, name));
    },
    rearmKeyboardAction(name: string): void {
      const type = actions[name];
      if (!input.retainReleasedUntilNeutral || !type) return;
      const player = localPlayer();
      setSource(player, name, 'local:keyboard', false);
      if (heldByAny(player, name)) return;
      rearm(player, name, type);
    },
    resumeNeutral(): void {
      for (const [player, names] of neutralWhilePaused) {
        for (const name of names) {
          if (heldByAny(player, name)) continue;
          const type = actions[name];
          if (!type) continue;
          rearm(player, name, type);
        }
      }
      neutralWhilePaused.clear();
    },
  };
}
