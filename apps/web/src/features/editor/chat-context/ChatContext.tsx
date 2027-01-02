import { useEffect, useMemo, useReducer, useRef, useState } from 'react';

import type { SceneDoc } from '@ogm/contracts/browser';

import { offerContext, type ContextChip } from '../../build-chat/context-draft';
import { unitOf, type History } from '../map/edit';
import { useOpenMap } from '../map/open-map';
import { useThing } from '../place/attach';
import { sceneWork, useSceneWork, watchSceneWork } from '../scenes/scene-work';
import { useEditorShell } from '../shell';
import { clearPointing, heardPointing, takeHeard, usePointing } from '../point/point-store';
import { usePlacedThings } from '../tools/placed-things';
import type { Heard } from '../point/trail';
import {
  buildContext,
  changedValues,
  contextParts,
  kindName,
  RECENT_MS,
  type ContextSource,
  type SceneStep,
} from './build';
import { usePlayRecord } from './use-play-record';

const MAX_STEPS = 20;

/** How a scene got to be what it is, where that was a step. A save or a newer revision is none. */
function stepOf(before: History, { past, present }: History): SceneStep['how'] | undefined {
  if (present === before.present) return undefined;
  if (present === before.future[0]) return 'redo';
  if (present === before.past.at(-1)) return 'undo';
  return past.at(-1) === before.present ? 'normal' : undefined;
}

/** The one piece that a step changed. One that is gone counts only where nothing came in its place. */
function changedPiece(before: SceneDoc, after: SceneDoc): string | undefined {
  const units = (doc: SceneDoc, other: SceneDoc) => [
    ...Object.keys(doc.objects)
      .filter((id) => doc.objects[id] !== other.objects[id])
      .map((id) => `object:${id}`),
    ...Object.entries(doc.layers).flatMap(([layer, { tiles = {} }]) =>
      Object.keys(tiles)
        .filter((cell) => tiles[cell] !== other.layers[layer]?.tiles?.[cell])
        .map((cell) => unitOf({ layer, cell })),
    ),
  ];
  const changed = units(after, before);
  const [one, ...others] = changed.length ? changed : units(before, after);
  return others.length ? undefined : one;
}

/** The steps on the open map scene, which the design's own history does not have. */
function useSceneSteps(gameId: string, scene: string | undefined): readonly SceneStep[] {
  const history = useSceneWork(gameId, scene ?? '').drawing?.history;
  const [seen, setSeen] = useState<{ scene?: string; steps: readonly SceneStep[] }>({ steps: [] });
  const last = useRef<{ scene?: string; history?: History }>({});
  useEffect(() => {
    const before = last.current;
    last.current = { scene, history };
    const how = before.scene === scene && before.history && history && stepOf(before.history, history);
    if (!how) return;
    const id = changedPiece(before.history!.present, history!.present);
    setSeen((now) => ({
      scene,
      steps: [...(now.scene === scene ? now.steps : []), { at: Date.now(), how, id }].slice(-MAX_STEPS),
    }));
  }, [scene, history]);
  return seen.scene === scene ? seen.steps : [];
}

const many = (count: number, one: string, more: string) => `${count} ${count === 1 ? one : more}`;

/** What the message box shows of the editor. A single thing is what it would be as an attachment. */
function chipsOf(
  source: ContextSource,
  thing: ReturnType<typeof useThing>,
  label: string | undefined,
): readonly ContextChip[] {
  const { selected, changed, recent, play } = contextParts(source, Date.now());
  const chips: ContextChip[] = [];
  const { points = [], area } = source.pointing ?? {};
  const named = (point: (typeof points)[number]) =>
    'spot' in point ? 'Spot' : (point.name ?? kindName(source.shell, point.kind) ?? point.kind);
  if (area) chips.push({ part: 'pointed', label: `Area, ${many(points.length, 'thing', 'things')}`, state: 'area' });
  else
    points.forEach((point, index) =>
      chips.push({ part: 'pointed', no: index + 1, label: named(point), state: JSON.stringify(point) }),
    );
  const [one] = points.length ? [] : selected;
  if (one) {
    const only = selected.length === 1;
    chips.push({
      part: 'selected',
      label: only ? (thing?.name ?? label ?? '1 thing') : `${selected.length} things`,
      image: only ? thing?.image : undefined,
      asset: only ? thing?.id : undefined,
      state: JSON.stringify(selected.map(({ canvas, id }) => [canvas, id])),
    });
  }
  /* A setting that differs and was just set is one change, and so is one that was set and undone again and again. */
  const steps = recent.filter(
    ({ control, id, kind }) =>
      !changed.some((by) => by.control === control && (by.target === undefined || [id, kind].includes(by.target))),
  );
  const places = steps.map((step) => (step.control ? `${step.control} ${step.id ?? step.kind}` : (step.id ?? step)));
  const count = changed.length + new Set(places).size;
  if (count) {
    const latest = [...(source.shell.editor.session.steps ?? []), ...source.sceneSteps].map(({ at }) => at);
    chips.push({
      part: 'changes',
      label: many(count, 'change', 'changes'),
      state: JSON.stringify([changed, Math.max(0, ...latest)]),
    });
  }
  if (play) {
    const { runs, won, lost } = play;
    const label = lost ? many(lost, 'defeat', 'defeats') : many(runs, 'run', 'runs');
    chips.push({ part: 'play', label, state: JSON.stringify([runs, won, lost]) });
  }
  return chips;
}

/** Tells the game's chat what is open, selected, changed and just played, for the next message. It draws nothing. */
export function ChatContext() {
  const shell = useEditorShell();
  const { controls, editor, gameId, scene, sessionStore } = shell;
  const { arena, baselineReady = true, chatKey, defaults, frame, overrideKeys, propertyDefaults, session } = editor;
  const map = useOpenMap((open) => open.map !== undefined) ? scene : undefined;
  const placed = usePlacedThings();
  const { selection, thing: find } = placed;
  const sceneSteps = useSceneSteps(gameId, map);
  const play = usePlayRecord(arena, frame);
  const points = usePointing((pointing) => pointing.points);
  const area = usePointing((pointing) => pointing.area);
  const [now, expire] = useReducer((times: number) => times + 1, 0);
  const compared = useMemo(
    () =>
      baselineReady
        ? changedValues({ controls, editor: { session, defaults, propertyDefaults, overrideKeys } })
        : undefined,
    [baselineReady, controls, session.doc, defaults, propertyDefaults, overrideKeys],
  );
  /* After an edit the game's own values load anew. Until then the last comparison stands. */
  const known = useRef<ContextSource['changed']>([]);
  if (compared) known.current = compared;
  const source: ContextSource = {
    ...{ shell, selection, sceneSteps, changed: known.current, play, pointing: { points, area } },
    map: map === undefined ? undefined : sceneWork(gameId, map).drawing?.history.present,
  };
  const latest = useRef(source);
  latest.current = source;

  const one = selection.length === 1 ? find(selection[0]) : undefined;
  const chips = JSON.stringify(chipsOf(source, useThing(one?.id, one?.asset), one?.label));
  /* What is only tried out in a side version is no setting of the main one. */
  const isTrial = session.ephemeral;
  const next = editor.manifest.editor?.next;
  /* The chat reads the things, the steps and Undo as they are when it acts, not as they were at this render. */
  const live = useRef({ placed, map, undo: editor.onUndo });
  live.current = { placed, map, undo: editor.onUndo };
  const settings = useMemo(() => {
    if (isTrial) return undefined;
    const steps = () => {
      const open = live.current.map;
      if (open === undefined) return sessionStore.getState().steps ?? [];
      const drawn = sceneWork(gameId, open).drawing?.history;
      return drawn ? [...drawn.past, drawn.present] : [];
    };
    const subscribe = (listener: () => void) => {
      const stops = [sessionStore.subscribe(listener), watchSceneWork(listener)];
      return () => stops.forEach((stop) => stop());
    };
    const history = { steps, subscribe, undo: () => live.current.undo() };
    return { controls, sessionStore, next, things: () => live.current.placed, history };
  }, [isTrial, controls, sessionStore, next, gameId]);
  const point = useMemo(
    () =>
      frame
        ? { hold: frame.holdPause, sent: (heard?: Heard) => (heard ? takeHeard(heard) : clearPointing()) }
        : undefined,
    [frame],
  );
  useEffect(() => {
    if (chatKey === undefined) return;
    return offerContext(chatKey, {
      chips: JSON.parse(chips) as ContextChip[],
      read: (without, heard) => {
        const source = latest.current;
        const pointing = heard && source.pointing && heardPointing(source.pointing, heard);
        return buildContext(pointing ? { ...source, pointing } : source, Date.now(), without);
      },
      editor: settings,
      point,
    });
  }, [chatKey, chips, settings, point]);

  /* A step stops being recent by itself. */
  const steps = session.steps;
  useEffect(() => {
    const ends = [...(steps ?? []), ...sceneSteps].map(({ at }) => at + RECENT_MS).filter((end) => end > Date.now());
    if (!ends.length) return;
    const timer = setTimeout(expire, Math.min(...ends) - Date.now());
    return () => clearTimeout(timer);
  }, [steps, sceneSteps, now]);
  return null;
}
