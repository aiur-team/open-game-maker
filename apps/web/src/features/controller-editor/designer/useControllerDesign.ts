import { layerControllerLayouts, type ControllerLayout, type GameManifest } from '@ogm/contracts/browser';
import { useEffect, useRef, useState } from 'react';

import { api } from '../../../lib/api/client';
import { CUSTOM, designFromHost, layoutFromDesign, savedDesign, seatDesign, shapeOf } from './design-layout';
import { EMPTY_DESIGN, type Design, type Frame } from './design-model';

type Inputs = GameManifest['inputs'];

/** Another game's published touch inputs, for copying its layout. */
export async function fetchGameControls(gameId: string): Promise<Inputs> {
  const { inputs } = await api<{ inputs: Inputs }>(`/games/${encodeURIComponent(gameId)}/controls`);
  return inputs;
}

/**
 * The controller designer's state on the Controls page: the design the canvas starts from, and saving. A saved design
 * opens as it was left; otherwise the canvas shows this game's own controls as play draws them, and copying this game
 * goes back to those. Custom starts empty; another game is copied without its actions. Every change saves the layout
 * the host plays, for the screen shape it was made in; turning the screen opens the canvas on that shape's places.
 * Where the maker of the game saved a layout, that is what this game's own controls are, as in play.
 */
export function useControllerDesign({
  inputs,
  gameId,
  value,
  base,
  onChange,
  frame,
  side,
  loadControls = fetchGameControls,
}: {
  inputs: Inputs;
  gameId: string;
  value: ControllerLayout | undefined;
  /** The layout the maker of the game gives every player. */
  base?: ControllerLayout | undefined;
  onChange(layout: ControllerLayout | undefined): void;
  frame: Frame;
  /** The player's Buttons side, so this game's own controls start where play draws them. */
  side?: 'left' | 'right';
  loadControls?: (gameId: string) => Promise<Inputs>;
}) {
  const opened = (layout: ControllerLayout | undefined) => {
    const played = layerControllerLayouts(layout, base, side);
    const saved = savedDesign(layout ?? played);
    return {
      source: (layout && saved?.source) ?? gameId,
      seed: saved
        ? seatDesign(saved.design, played, inputs, frame, side)
        : designFromHost(inputs, played, frame, true, side),
    };
  };
  /* The version is bumped on every new seed, so the canvas starts again from it. */
  const [state, setState] = useState(() => ({ ...opened(value), version: 0 }));
  /* A layout saved elsewhere (another tab) opens in the canvas, so the next edit never overwrites it. */
  const written = useRef(value);
  const save = (layout: ControllerLayout | undefined) => {
    written.current = layout;
    onChange(layout);
  };
  useEffect(() => {
    if (JSON.stringify(value) === JSON.stringify(written.current)) return;
    written.current = value;
    setState((current) => ({ ...opened(value), version: current.version + 1 }));
  }, [value]);
  const shape = shapeOf(frame);
  const seated = useRef(shape);
  useEffect(() => {
    if (seated.current === shape) return;
    seated.current = shape;
    setState((current) => ({ ...opened(written.current), version: current.version + 1 }));
  }, [shape]);
  /* Only the newest pick applies: a slow copy that lands after a later pick is dropped. */
  const picks = useRef(0);

  const start = (source: string, seed: Design) =>
    setState((current) => ({ source, seed, version: current.version + 1 }));

  const choose = async (source: string) => {
    const pick = ++picks.current;
    if (source === gameId) {
      start(source, opened(undefined).seed);
      save(undefined);
      return;
    }
    if (source === CUSTOM) {
      start(source, EMPTY_DESIGN);
      save(layoutFromDesign(EMPTY_DESIGN, CUSTOM, inputs, shape));
      return;
    }
    try {
      const controls = await loadControls(source);
      if (pick !== picks.current) return;
      const copied = designFromHost(controls, undefined, frame, false);
      start(source, copied);
      save(layoutFromDesign(copied, source, inputs, shape));
    } catch {
      /* The game's controls could not be read; the canvas keeps what it shows. */
    }
  };

  return {
    /** What the layout was made from: this game, Custom or the game copied. */
    source: state.source,
    seed: state.seed,
    seedKey: `${state.source}:${state.version}`,
    choose,
    save: (design: Design) => save(layoutFromDesign(design, state.source, inputs, shape, written.current)),
  };
}
