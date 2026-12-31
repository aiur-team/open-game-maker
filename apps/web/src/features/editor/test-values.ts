import { useRef, useState } from 'react';

import { editorSubcategories, type EditorCategory, type EditorDecl } from '@ogm/contracts/browser';

import type { GameFrameController } from './frame';

type TestValue = NonNullable<EditorDecl['test']>[number];
type Values = Readonly<Record<string, unknown>>;

/** The switches for one test. They are no settings: no transaction, save or design document ever holds one. */
export type TestValues = {
  /** What the running build declares and takes. */
  declared: readonly TestValue[];
  /** The complete set. */
  values: Values;
  set(id: string, value: unknown): void;
};

const none: readonly TestValue[] = [];
const declaredBy = (frame: GameFrameController | undefined): readonly TestValue[] =>
  (frame?.supports?.('test') && frame.state().manifest?.editor?.test) || none;

/**
 * They last as long as the arena's layout: from one try to the next, and never into another game. The SDK puts the
 * game's own back when the arena closes, so each fight brings the complete set along.
 */
export function useTestValues(frame: GameFrameController | undefined, game: string, isOpen: () => boolean) {
  const kept = useRef<{ game: string; changed: Values }>({ game, changed: {} });
  const [, show] = useState<Values>();
  if (kept.current.game !== game) kept.current = { game, changed: {} };
  const declared = declaredBy(frame);
  const whole = () => {
    const { changed } = kept.current;
    return Object.fromEntries(
      declaredBy(frame).map(({ id, default: own }) => [id, Object.hasOwn(changed, id) ? changed[id] : own]),
    );
  };
  const tests: TestValues = {
    declared,
    values: whole(),
    set(id, value) {
      kept.current = { game, changed: { ...kept.current.changed, [id]: value } };
      show(kept.current.changed);
      if (isOpen()) frame?.setTest?.(whole());
    },
  };
  /** What starting a fight sends along. */
  const sent = () => (declaredBy(frame).length ? { test: whole() } : {});
  return { tests, sent };
}

/** Whether the category's gear shows the switches: things fight in it, and the build has some. */
export const showsTests = (category: EditorCategory | undefined, tests: TestValues | undefined) =>
  !!category &&
  !!tests?.declared.length &&
  (category.canvas === 'arena' || editorSubcategories(category).some(({ kind }) => kind === 'test'));
