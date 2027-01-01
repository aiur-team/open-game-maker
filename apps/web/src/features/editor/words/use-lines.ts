import { useEffect, useRef, useState } from 'react';

import type { EditorLine } from '@ogm/contracts/browser';

import { useEditorShell } from '../shell';

/**
 * The texts of the running game. Asked again when another build runs, when play ends and when the changed lines are
 * others; `again` asks at any other moment. The last answer stays until the next one is there.
 */
export function useLines(changed: readonly string[]) {
  const { editor, playing } = useEditorShell();
  const { frame } = editor;
  const answers = frame?.supports?.('lines') === true;
  const [lines, setLines] = useState<readonly EditorLine[]>();
  const [asked, setAsked] = useState(0);
  /* A game answers what is on screen first. A list that jumps with every line that is shown can't be read. */
  const order = useRef(new Map<string, number>());
  const ids = JSON.stringify([...changed].sort());

  useEffect(() => {
    if (!frame?.lines || !answers || playing) return;
    let isOld = false;
    const ask = async () => {
      const found = (await frame.lines?.()) ?? [];
      /* A long list is cut to what fits in a message, and a changed line must not look as if it were gone. */
      const known = new Set(found.map(({ id }) => id));
      const missing = (JSON.parse(ids) as string[]).filter((id) => !known.has(id));
      const more = missing.length ? ((await frame.lines?.(missing)) ?? []) : [];
      if (isOld) return;
      const all = [...found, ...more];
      for (const { id } of all) if (!order.current.has(id)) order.current.set(id, order.current.size);
      setLines(all.sort((a, b) => order.current.get(a.id)! - order.current.get(b.id)!));
    };
    /* A game that is starting again does not answer. It is asked again once it runs. */
    ask().catch(() => undefined);
    return () => void (isOld = true);
  }, [frame, answers, playing, ids, asked]);

  return { lines, again: () => setAsked((count) => count + 1) };
}
