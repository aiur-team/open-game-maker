import { useEffect, useRef, useState } from 'react';

import type { PanelChange } from '../DevPanelHost';
import type { Hd2dReport } from '../frame';
import { sameDoc, setClouds, setShafts, type Hd2dDoc } from './controls';

export type Hd2dPanelProps = {
  report?: Hd2dReport;
  apply?(doc: Hd2dDoc, weather?: string): void;
  onSave?(doc: Hd2dDoc, defaults?: readonly PanelChange[]): Promise<boolean>;
  captureSavedLook?(): Promise<string | undefined>;
};

/** Frame reports can echo older edits, so keep a short record of the documents sent for this scene. */
const ECHOES = 24;

export function useHd2dDraft({ report, apply, onSave, captureSavedLook }: Hd2dPanelProps = {}) {
  const [draft, setDraft] = useState<Hd2dDoc>();
  const [kept, setKept] = useState<Hd2dDoc>();
  const [savedLook, setSavedLook] = useState<string>();
  const [weather, setWeather] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const savePending = useRef(false);
  const scene = useRef(0);
  const recent = useRef<Hd2dDoc[]>([]);
  const parked = useRef<Pick<Hd2dDoc['lighting'], 'clouds' | 'shafts'>>({});
  const queued = useRef<{ doc: Hd2dDoc; weather?: string } | undefined>(undefined);
  const frame = useRef<number | undefined>(undefined);
  const applyRef = useRef(apply);
  applyRef.current = apply;

  useEffect(() => {
    const current = report?.doc as Hd2dDoc | null | undefined;
    setWeather(report?.weather);
    if (current && recent.current.some((sent) => sameDoc(sent, current))) return;
    // A new runtime document supersedes pending work for the previous scene.
    scene.current += 1;
    recent.current = current ? [current] : [];
    parked.current = {};
    queued.current = undefined;
    savePending.current = false;
    setKept(current ?? undefined);
    setSavedLook(undefined);
    setDraft(current ?? undefined);
    setSaving(false);
    setError(undefined);
  }, [report]);

  useEffect(
    () => () => {
      scene.current += 1;
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
      frame.current = undefined;
      queued.current = undefined;
    },
    [],
  );

  if (!draft || !kept || !apply) return undefined;

  const flush = () => {
    frame.current = undefined;
    const next = queued.current;
    queued.current = undefined;
    if (!next) return;
    recent.current = [...recent.current.slice(1 - ECHOES), next.doc];
    applyRef.current?.(next.doc, next.weather);
  };

  const push = (doc: Hd2dDoc, preview = weather) => {
    setDraft(doc);
    setWeather(preview);
    queued.current = { doc, weather: preview };
    if (frame.current !== undefined) return;
    frame.current = requestAnimationFrame(flush);
  };

  return {
    draft,
    kept,
    savedLook,
    weather,
    push,
    saving,
    error,
    changed: !sameDoc(draft, kept),
    toggleClouds(on: boolean) {
      if (!on) parked.current.clouds = draft.lighting.clouds;
      push(setClouds(draft, on, parked.current.clouds));
    },
    toggleShafts(on: boolean) {
      if (!on) parked.current.shafts = draft.lighting.shafts;
      push(setShafts(draft, on, parked.current.shafts));
    },
    revert() {
      setError(undefined);
      push(kept);
    },
    async save(defaults?: readonly PanelChange[]) {
      if (!onSave || savePending.current) return;
      const activeScene = scene.current;
      savePending.current = true;
      setSaving(true);
      setError(undefined);
      try {
        if (frame.current !== undefined) {
          cancelAnimationFrame(frame.current);
          flush();
        }
        // Ask the game for a fresh still while the saved draft is the current preview.
        const still = captureSavedLook?.().catch(() => undefined);
        const saved = await (defaults?.length ? onSave(draft, defaults) : onSave(draft));
        const image = saved ? await still : undefined;
        if (scene.current === activeScene) {
          if (saved) {
            setKept(draft);
            setSavedLook(image);
          } else setError('Could not save the lighting. Try again.');
        }
      } catch {
        if (scene.current === activeScene) setError('Could not save the lighting. Try again.');
      } finally {
        if (scene.current === activeScene) {
          savePending.current = false;
          setSaving(false);
        }
      }
    },
  };
}
