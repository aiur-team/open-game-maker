import type { ControllerLayout, GameManifest } from '@ogm/contracts/browser';
import { useState } from 'react';

import { api } from '../../../lib/api/client';
import { CUSTOM, designFromHost, layoutFromDesign, savedDesign } from './design-layout';
import { EMPTY_DESIGN, type Design, type Frame } from './design-model';

type Inputs = GameManifest['inputs'];

/** Another game's published touch inputs, for copying its layout. */
export async function fetchGameControls(gameId: string): Promise<Inputs> {
  const { inputs } = await api<{ inputs: Inputs }>(`/games/${encodeURIComponent(gameId)}/controls`);
  return inputs;
}

/**
 * The controller designer's state on the Controls page: what Edit shows, the design the canvas starts from, and
 * saving. A saved design opens as it was left. Otherwise Edit shows this game and the canvas its own controls as play
 * draws them; picking this game again goes back to those. Custom starts empty; another game is copied without its
 * actions. Every change saves the layout the host plays.
 */
export function useControllerDesign({
  inputs,
  gameId,
  value,
  onChange,
  frame,
  loadControls = fetchGameControls,
}: {
  inputs: Inputs;
  gameId: string;
  value: ControllerLayout | undefined;
  onChange(layout: ControllerLayout | undefined): void;
  frame: Frame;
  loadControls?: (gameId: string) => Promise<Inputs>;
}) {
  const [state, setState] = useState(() => {
    const saved = savedDesign(value);
    return {
      source: saved?.source ?? gameId,
      title: '',
      seed: saved?.design ?? designFromHost(inputs, value, frame, true),
      /* Bumped on every new seed, so the canvas starts again from it. */
      version: 0,
    };
  });
  const [loading, setLoading] = useState<string>();

  const start = (source: string, title: string, seed: Design) =>
    setState((current) => ({ source, title, seed, version: current.version + 1 }));

  const choose = async (source: string, title: string) => {
    if (source === gameId) {
      start(source, title, designFromHost(inputs, undefined, frame, true));
      onChange(undefined);
      return;
    }
    if (source === CUSTOM) {
      start(source, title, EMPTY_DESIGN);
      onChange(layoutFromDesign(EMPTY_DESIGN, CUSTOM, inputs));
      return;
    }
    setLoading(source);
    try {
      const copied = designFromHost(await loadControls(source), undefined, frame, false);
      start(source, title, copied);
      onChange(layoutFromDesign(copied, source, inputs));
    } catch {
      /* The game's controls could not be read; Edit stays on what the canvas shows. */
    } finally {
      setLoading(undefined);
    }
  };

  return {
    /** What Edit shows: a game id or Custom, held on the game being copied while its controls load. */
    source: loading ?? state.source,
    title: state.title,
    seed: state.seed,
    seedKey: `${state.source}:${state.version}`,
    choose,
    save: (design: Design) => onChange(layoutFromDesign(design, state.source, inputs)),
  };
}
