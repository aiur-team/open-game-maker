import type { ControllerLayout, GameManifest } from '@ogm/contracts/browser';
import { useEffect, useRef, useState } from 'react';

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
  side,
  loadControls = fetchGameControls,
}: {
  inputs: Inputs;
  gameId: string;
  value: ControllerLayout | undefined;
  onChange(layout: ControllerLayout | undefined): void;
  frame: Frame;
  /** The player's Buttons side, so this game's own controls start where play draws them. */
  side?: 'left' | 'right';
  loadControls?: (gameId: string) => Promise<Inputs>;
}) {
  const opened = (layout: ControllerLayout | undefined) => {
    const saved = savedDesign(layout);
    return {
      source: saved?.source ?? gameId,
      seed: saved?.design ?? designFromHost(inputs, layout, frame, true, side),
    };
  };
  /* The version is bumped on every new seed, so the canvas starts again from it. */
  const [state, setState] = useState(() => ({ ...opened(value), title: '', version: 0 }));
  /* A layout saved elsewhere (another tab) opens in the canvas, so the next edit never overwrites it. */
  const written = useRef(value);
  const save = (layout: ControllerLayout | undefined) => {
    written.current = layout;
    onChange(layout);
  };
  useEffect(() => {
    if (JSON.stringify(value) === JSON.stringify(written.current)) return;
    written.current = value;
    setState((current) => ({ ...opened(value), title: '', version: current.version + 1 }));
  }, [value]);
  const [loading, setLoading] = useState<string>();
  /* Only the newest pick applies: a slow copy that lands after a later pick is dropped. */
  const picks = useRef(0);

  const start = (source: string, title: string, seed: Design) =>
    setState((current) => ({ source, title, seed, version: current.version + 1 }));

  const choose = async (source: string, title: string) => {
    const pick = ++picks.current;
    setLoading(undefined);
    if (source === gameId) {
      start(source, title, designFromHost(inputs, undefined, frame, true, side));
      save(undefined);
      return;
    }
    if (source === CUSTOM) {
      start(source, title, EMPTY_DESIGN);
      save(layoutFromDesign(EMPTY_DESIGN, CUSTOM, inputs));
      return;
    }
    setLoading(source);
    try {
      const controls = await loadControls(source);
      if (pick !== picks.current) return;
      const copied = designFromHost(controls, undefined, frame, false);
      start(source, title, copied);
      save(layoutFromDesign(copied, source, inputs));
    } catch {
      /* The game's controls could not be read; Edit stays on what the canvas shows. */
    } finally {
      if (pick === picks.current) setLoading(undefined);
    }
  };

  return {
    /** What Edit shows: a game id or Custom, held on the game being copied while its controls load. */
    source: loading ?? state.source,
    title: state.title,
    seed: state.seed,
    seedKey: `${state.source}:${state.version}`,
    choose,
    save: (design: Design) => save(layoutFromDesign(design, state.source, inputs)),
  };
}
