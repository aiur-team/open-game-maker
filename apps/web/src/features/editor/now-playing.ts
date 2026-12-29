import { useEffect, useState } from 'react';

import type { EditorCategory, NowPlaying } from '@ogm/contracts/browser';

import { isSoundSlot, nameFromId, ownName } from './asset-slots';
import type { EditorShell } from './shell/context';

export type SoundReport = NowPlaying & {
  /** The picks, as `soundKey` writes them, that this build has said it has no file for. */
  missing: readonly string[];
};

export const soundKey = ({ control, pick }: { control: string; pick: string }) => `${control} ${pick}`;

/** The report after another message. What a build once lacked it lacks until it says otherwise. */
export function afterReport(before: SoundReport | undefined, playing: NowPlaying): SoundReport {
  const missing = new Set(before?.missing);
  for (const pick of [playing.music, ...(playing.effects ?? [])])
    if (pick?.missing) missing.add(soundKey(pick));
    else if (pick) missing.delete(soundKey(pick));
  return { ...playing, missing: [...missing] };
}

/* An effect is over at once: its row shows it for as long as it takes to see. */
const EFFECT_MS = 1_000;

/** The rows that are heard in the game now, and those it can't play yet. Nothing for a build that doesn't tell. */
export function useSounding({ editor }: Pick<EditorShell, 'editor'>) {
  const report = editor.frame?.state().playing;
  const effects = report?.effects;
  const [over, setOver] = useState<unknown>();
  useEffect(() => {
    if (!effects) return;
    const timer = setTimeout(() => setOver(effects), EFFECT_MS);
    return () => clearTimeout(timer);
  }, [effects]);
  const heard = [report?.music, ...(effects !== over ? (effects ?? []) : [])];
  return {
    heard: new Set(heard.flatMap((pick) => (pick ? soundKey(pick) : []))),
    missing: new Set(report?.missing),
  };
}

/** The song the game plays now, when its place is in this category. */
export function songOf({ editor, controls }: EditorShell, { subcategories }: EditorCategory): string | undefined {
  const music = editor.frame?.state().playing?.music;
  if (!music) return undefined;
  const leaves = subcategories.flatMap((chip) => (chip.kind === 'group' ? chip.subcategories : [chip]));
  const isHere = leaves.some((leaf) => leaf.kind === 'controls' && leaf.controls.includes(music.control));
  const control = isHere && controls.find(({ id }) => id === music.control);
  return control && isSoundSlot(control) ? (ownName(control, music.pick) ?? nameFromId(music.pick)) : undefined;
}
