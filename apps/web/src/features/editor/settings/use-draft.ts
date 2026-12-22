import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

import { useEditorShell } from '../shell';
import type { EditorIntent } from '../transactions';

type Value = { value: unknown };

/** Longer than the wait before a held key or stick repeats, so holding one is a single change too. */
const REST_MS = 600;

/**
 * A setting whose value moves through steps, such as a slider under a thumb. The running game shows every step at once.
 * The design saves the one it stops at: when the pointer lets go, when the input loses focus or when nothing has moved
 * for a while. So one drag is one Undo.
 */
export function useDraft({
  isSaved,
  save,
  preview,
  restMs = REST_MS,
}: {
  /** The design already holds this value. */
  isSaved(value: unknown): boolean;
  save(value: unknown): void;
  /** The change to show in the running game for a step. */
  preview?(value: unknown): EditorIntent;
  restMs?: number;
}) {
  const { editor, sessionStore } = useEditorShell();
  const { frame, session } = editor;
  const { doc, headRev, saved } = session;
  const [step, setStep] = useState<Value>();
  /** Saving. The row shows it until the design does, or has gone back to what it was. */
  const [sent, setSent] = useState<Value>();
  const latest = useRef({ step, sent, isSaved, save, preview });
  latest.current = { step, sent, isSaved, save, preview };
  const held = useRef(false);
  const rest = useRef<ReturnType<typeof setTimeout>>(undefined);

  const settle = (last = latest.current.step) => {
    clearTimeout(rest.current);
    if (!last) return;
    const { sent, isSaved, save } = latest.current;
    latest.current.step = undefined;
    setStep(undefined);
    if (sent ? Object.is(sent.value, last.value) : isSaved(last.value)) return;
    latest.current.sent = last;
    setSent(last);
    save(last.value);
  };

  useEffect(() => {
    const letGo = () => {
      if (!held.current) return;
      held.current = false;
      settle();
    };
    window.addEventListener('pointerup', letGo, true);
    window.addEventListener('pointercancel', letGo, true);
    return () => {
      window.removeEventListener('pointerup', letGo, true);
      window.removeEventListener('pointercancel', letGo, true);
      settle();
    };
    // `settle` reads the latest render through its ref.
  }, []);

  /* Again when another change is saved, because the game is then sent the design without this step. */
  useEffect(() => {
    if (!step) return;
    try {
      const change = latest.current.preview?.(step.value);
      /* A value refused on the way is taken back when it is saved. */
      if (change) frame?.applyDesign(headRev, change.doc, change.patches, () => undefined);
    } catch {
      /* A game that is starting again cannot show the step. It gets the value once that is saved. */
    }
  }, [step, frame, doc, headRev]);

  useEffect(() => {
    if (!sent || saved === 'saving' || saved === 'retrying') return;
    const timer = setTimeout(() => {
      /* A session that has moved on since this render renders again, and that asks again. */
      const now = sessionStore.getState();
      if (now.doc === doc && now.saved === saved) setSent(undefined);
    });
    return () => clearTimeout(timer);
  }, [sent, doc, saved, sessionStore]);

  return {
    /** What to show in place of the saved value. */
    draft: step ?? sent,
    /** One step of a drag, a held key or typing. */
    move(value: unknown) {
      setStep({ value });
      clearTimeout(rest.current);
      if (!held.current) rest.current = setTimeout(settle, restMs);
    },
    /** A value picked in one tap. */
    pick: (value: unknown) => settle({ value }),
    /** For the element around the input. */
    row: {
      onPointerDown() {
        held.current = true;
        clearTimeout(rest.current);
      },
      onBlur() {
        held.current = false;
        settle();
      },
      onKeyDown({ key }: KeyboardEvent) {
        if (key === 'Enter') settle();
      },
    },
  };
}
