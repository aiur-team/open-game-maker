import { useEffect, useRef, useState } from 'react';

import { GlassBoardButton } from '../../../components/glass';
import type { useCompare } from '../settings/compare';
import { EditorIcon, useEditorShell } from '../shell';
import { SplitCompare } from '../SplitCompare';

/** A game that eases into a change is there by then. */
export const SAVED_LOOK_MS = 300;

/**
 * The saved look and the look now, side by side. The game shows the saved values for as long as their picture takes, so
 * it can be made at any time, also when the panel opens with changes in it.
 */
export function SplitButton({ compare }: { compare: ReturnType<typeof useCompare> }) {
  const { captureLook, compareRoot } = useEditorShell().editor;
  const { setOn, disabled } = compare;
  const isOn = useRef(compare.isOn);
  isOn.current = compare.isOn;
  const button = useRef<HTMLButtonElement>(null);
  const [before, setBefore] = useState<string>();
  const [isTaking, setTaking] = useState(false);
  useEffect(() => {
    if (!isTaking || !captureLook) return;
    let current = true;
    const done = (picture?: string) => {
      if (!current) return;
      setTaking(false);
      /* Something else ended Compare meanwhile, so this may be a picture of the look now. */
      if (isOn.current) setBefore(picture);
      setOn(false);
    };
    setOn(true);
    const timer = setTimeout(() => void captureLook(true).then(done, () => done()), SAVED_LOOK_MS);
    return () => {
      current = false;
      clearTimeout(timer);
      setOn(false);
    };
  }, [isTaking, captureLook, setOn]);
  /* After Revert or a save there is nothing to compare, and the next change is compared with other values. */
  useEffect(() => {
    if (disabled) setBefore(undefined);
  }, [disabled]);
  const panel = button.current?.closest<HTMLElement>('[data-editor-nav]');
  return (
    <>
      <GlassBoardButton
        ref={button}
        className="gb round"
        aria-label="Saved and now, side by side"
        aria-pressed={isTaking || before !== undefined}
        disabled={isTaking || disabled || !captureLook || !compareRoot}
        onClick={() => (before === undefined ? setTaking(true) : setBefore(undefined))}
      >
        <EditorIcon name="split" size={20} />
      </GlassBoardButton>
      {before && compareRoot ? <SplitCompare before={before} root={compareRoot} panel={panel} isBoard /> : null}
    </>
  );
}
