import { useEffect, useRef, useState } from 'react';

import type { DesignDoc } from '@ogm/contracts/browser';

import { sameDoc, type Hd2dDoc } from '../hd2d/controls';
import type { Compared } from '../settings/compare';
import { isLocked } from '../settings/control-inputs';
import { useDraft } from '../settings/use-draft';
import { useEditorShell, type EditorControls } from '../shell';
import { lightCommand, lightFrom, lightIn, readsAs, type Light } from './light';

type Shown = { doc: Hd2dDoc; weather?: string };

/** Draws a light in the running game without saving it: once a frame however fast a slider moves, and always the last. */
function useGameLight() {
  const { frame } = useEditorShell().editor;
  const running = useRef(frame);
  running.current = frame;
  const waiting = useRef<Shown>(undefined);
  const timer = useRef<number>(undefined);
  const send = () => {
    if (timer.current !== undefined) cancelAnimationFrame(timer.current);
    timer.current = undefined;
    const next = waiting.current;
    waiting.current = undefined;
    if (next) running.current?.applyHd2d?.(next.doc, next.weather);
  };
  useEffect(() => send, []);
  return (next: Shown) => {
    waiting.current = next;
    timer.current ??= requestAnimationFrame(send);
  };
}

/**
 * The light of the running scene, as the creator changes it: the game shows every step, and the design saves the one a
 * drag ends at. So one drag is one Undo, as for every other setting.
 */
export function useLight(light: Light, list: EditorControls, compared: Compared) {
  const { editor } = useEditorShell();
  const { session, defaults, propertyDefaults, frame } = editor;
  const reported = frame?.state().hd2d?.weather;
  const [weather, setWeather] = useState(reported);
  useEffect(() => setWeather(reported), [reported]);
  const draw = useGameLight();
  const held = lightIn(session.doc, light);
  /** The version players have, or the build without one. */
  const shipped = propertyDefaults ?? defaults ?? session.doc;
  const saved = lightIn(shipped, light);
  /** The game shows this one, which the design does not hold yet. */
  const drawn = useRef<Hd2dDoc>(undefined);
  const { draft, move, pick, row } = useDraft({
    isSaved: (doc) => sameDoc(doc, held),
    save: (doc) => editor.onCommand(lightCommand(session.doc, light, doc as Hd2dDoc)),
    show: (doc) => {
      drawn.current = doc as Hd2dDoc;
      draw({ doc: drawn.current, weather });
    },
  });
  /* A save that was refused, or undone meanwhile, leaves the game with a light the design does not have. */
  useEffect(() => {
    if (draft || !drawn.current) return;
    if (!sameDoc(drawn.current, held)) draw({ doc: held, weather });
    drawn.current = undefined;
  }, [draft, held]);

  const compare = compared.get(light.control);
  const doc = compare ? lightFrom(compare.value, light) : ((draft?.value as Hd2dDoc | undefined) ?? held);
  return {
    doc,
    saved,
    weather,
    disabled: isLocked(session) || compare !== undefined,
    resetDisabled: list.disabled,
    isCompared: compare !== undefined,
    move,
    pick,
    row,
    /** Puts one part back. The last one takes the change off the design, as Revert does. */
    reset(next: Hd2dDoc) {
      if (!readsAs(next, saved)) return pick(next);
      const lights = (doc: DesignDoc) => {
        const command = lightCommand(doc, light, saved);
        return command.op === 'set' ? command.value : undefined;
      };
      /* Another scene may still have a change of its own. */
      if (!sameDoc(lights(session.doc), lights(shipped))) pick(saved);
      else list.reset(light.control);
    },
    /** Only a preview: a weather belongs to the game, and nothing saves it. */
    preview(name: string) {
      setWeather(name);
      draw({ doc, weather: name });
    },
  };
}
export type LightEdit = ReturnType<typeof useLight>;
