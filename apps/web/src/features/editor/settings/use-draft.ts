import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';

import type { EditorSessionState } from '../session';
import { useEditorShell } from '../shell';
import type { EditorIntent } from '../transactions';
import { isSame } from './control-inputs';

type Value = { value: unknown };
/** The change that brings the running game to a value. Without one the game waits for the save. */
type Preview = (value: unknown) => Pick<EditorIntent, 'doc' | 'patches'> | undefined;

/** Longer than the wait before a held key or stick repeats, so holding one is a single change too. */
const REST_MS = 600;

/** A value that waits for the server is in the design already, unless it was refused. Then its row follows Undo again. */
const isComing = ({ saved, error }: Pick<EditorSessionState, 'saved' | 'error'>, isInDesign: boolean) =>
  saved === 'saving' || (saved === 'retrying' && !isInDesign && !error);

/** Brings the running game to a value without saving it. The game may refuse it and play on. */
function useShow(preview?: Preview, own?: (value: unknown) => void) {
  const { frame, session } = useEditorShell().editor;
  return (value: unknown) => {
    if (own) return own(value);
    try {
      const change = preview?.(value);
      if (change) frame?.applyDesign(session.headRev, change.doc, change.patches, () => undefined);
    } catch {
      /* A game that is starting again cannot show it. It gets the value with the design. */
    }
  };
}

interface DraftOptions {
  /** The design already holds this value. */
  isSaved(value: unknown): boolean;
  /** The running game already has this value. It can differ from the design's, such as after its own menu changed it. */
  isShown?(value: unknown): boolean;
  save(value: unknown): void;
  preview?: Preview;
  /** Shows a step in the running game in a way of its own, in place of `preview`. */
  show?(value: unknown): void;
  restMs?: number;
}

/**
 * A setting whose value moves through steps, such as a slider under a thumb. The running game shows every step at once.
 * The design saves the one it stops at: when the pointer lets go, when the input loses focus or when nothing has moved
 * for a while. So one drag is one Undo.
 */
export function useDraft({ isSaved, isShown = () => true, save, preview, show: own, restMs = REST_MS }: DraftOptions) {
  const { editor, sessionStore } = useEditorShell();
  const { frame, session } = editor;
  const { doc, headRev, saved, error } = session;
  const [step, setStep] = useState<Value>();
  /** Saving. The row shows it until the design does, or has gone back to what it was. */
  const [sent, setSent] = useState<Value>();
  const latest = useRef({ step, sent, isSaved, save });
  latest.current = { step, sent, isSaved, save };
  const show = useShow(preview, own);
  /** The finger that holds it. Another one on the screen does not let go of it. */
  const held = useRef<{ pointer: number }>(undefined);
  const rest = useRef<ReturnType<typeof setTimeout>>(undefined);

  const settle = (last = latest.current.step) => {
    clearTimeout(rest.current);
    if (!last) return;
    const { sent, isSaved, save } = latest.current;
    latest.current.step = undefined;
    setStep(undefined);
    if (sent ? isSame(sent.value, last.value) : isSaved(last.value)) return;
    latest.current.sent = last;
    setSent(last);
    save(last.value);
  };

  useEffect(() => {
    const letGo = ({ pointerId }: PointerEvent) => {
      if (held.current?.pointer !== pointerId) return;
      held.current = undefined;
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

  /* Again when another change is saved: the game is then sent the design without this step. A refused step waits for the save. */
  useEffect(() => {
    if (step) show(step.value);
  }, [step, frame, doc, headRev]);

  useEffect(() => {
    if (!sent || isComing({ saved, error }, latest.current.isSaved(sent.value))) return;
    const timer = setTimeout(() => {
      /* A session that has moved on since this render renders again, and that asks again. */
      const now = sessionStore.getState();
      if (now.doc === doc && now.saved === saved) setSent(undefined);
    });
    return () => clearTimeout(timer);
  }, [sent, doc, saved, error, sessionStore]);

  return {
    /** What to show in place of the saved value. */
    draft: step ?? sent,
    /** What is on its way to the design, which does not hold it yet while an earlier save waits. */
    sent,
    /** One step of a drag, a held key or typing. */
    move(value: unknown) {
      setStep({ value });
      clearTimeout(rest.current);
      if (!held.current) rest.current = setTimeout(settle, restMs);
    },
    /** A value picked in one tap. The design may hold it already while the running game has another one. */
    pick(value: unknown) {
      if (!sent && isSaved(value) && !isShown(value)) show(value);
      settle({ value });
    },
    /** The step is done: another value of the same setting is about to be picked. */
    settle: () => settle(),
    /** For the element around the input. */
    row: {
      onPointerDown({ pointerId }: ReactPointerEvent) {
        held.current ??= { pointer: pointerId };
        clearTimeout(rest.current);
      },
      onBlur() {
        held.current = undefined;
        settle();
      },
      onKeyDown({ key }: KeyboardEvent) {
        if (key === 'Enter') settle();
      },
    },
  };
}
