import { editorControlSets, editorSubcategories } from '@ogm/contracts/browser';
import type { GameManifest } from '@ogm/contracts/game';

import { firstDifference } from '../json.js';
import type { Check, Session } from '../types.js';
import { fail, pass, unchecked, withSession } from './util.js';

/** What a build must be able to do for the editor, by who asks for it. The names are those of `ready.editor`. */
function needs(manifest: GameManifest): Map<string, string[]> {
  const categories = manifest.editorCategories ?? [];
  const all = new Map<string, string[]>();
  const need = (who: string, ...names: string[]) => all.set(who, [...new Set([...(all.get(who) ?? []), ...names])]);
  for (const category of categories) {
    const entries = editorSubcategories(category);
    if (category.canvas === 'arena' || entries.some(({ kind }) => kind === 'test')) need('arena', 'arena');
    if (category.canvas === 'arena') need('arena', 'project', 'track');
    if (category.canvas === 'level') need('level', 'track');
    if (category.canvas === 'scene' || entries.some(({ kind }) => kind === 'scenes')) need('scene', 'scene');
    if (editorControlSets(category).some(({ actions }) => actions?.length)) need('actions', 'action');
  }
  if (manifest.capabilities.includes('editor.project')) need('editor.project', 'project');
  if (manifest.editor?.test?.length) need('test values', 'test');
  return all;
}

/** Plays two seconds to the side, always the same way. */
async function play(session: Session, manifest: GameManifest) {
  const sticks = Object.entries(manifest.inputs.actions).filter(([, kind]) => kind === 'stick');
  await session.press(Object.fromEntries(sticks.map(([id]) => [id, { x: 1, y: 0 }])));
  await session.advanceTime(2_000);
  return session.text();
}

/** What is wrong with the game's way back to a moment. */
async function rewindFault(session: Session, manifest: GameManifest): Promise<string | undefined> {
  const start = await play(session, manifest);
  const marked = await session.mark();
  if (!marked.ok) return `it cannot be marked: ${marked.reason}`;
  const first = await play(session, manifest);
  const again = await session.again();
  if (!again.ok) return `it does not go back: ${again.reason}`;
  const back = firstDifference(await session.text(), start);
  if (back !== null) return `going back left ${back} changed`;
  const second = firstDifference(await play(session, manifest), first);
  return second === null ? undefined : `after going back the same play ends with another ${second}`;
}

/** The editor leaves out a tool whose hook is missing and says nothing. Each feature a game declares must have its own. */
export const c16EditorSupport: Check = {
  id: 'C16',
  name: 'editor-support',
  async run(ctx) {
    return withSession(ctx, {}, async (session) => {
      const { manifest } = ctx.game;
      const declared = needs(manifest);
      const faults = [...declared].flatMap(([who, names]) => {
        const missing = names.filter((name) => !session.support.includes(name));
        return missing.length ? [`${who} needs ${missing.join(', ')}`] : [];
      });
      const rewinds = session.support.includes('mark');
      const fault = rewinds ? await rewindFault(session, manifest) : undefined;
      if (fault) faults.push(`rewinds: ${fault}`);
      if (faults.length) return fail(faults.join('; '));
      if (!declared.size && !rewinds) return unchecked('the game declares nothing for the editor');
      const found = [...declared.keys(), ...(rewinds ? ['rewinds'] : [])];
      return pass(`${found.join(', ')}: all there`);
    });
  },
};
