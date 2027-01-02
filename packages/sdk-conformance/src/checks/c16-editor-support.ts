import { editorControlSets, editorSubcategories } from '@ogm/contracts/browser';
import type { GameManifest } from '@ogm/contracts/game';

import { firstDifference } from '../json.js';
import type { Check, GameText, Session } from '../types.js';
import { fail, OLDER_SDK, pass, unchecked, withSession } from './util.js';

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

/** How many moments are tried. A game may refuse one, such as in the middle of a fight. */
const MOMENTS = 5;

/** What is wrong with the game's way back to a moment, or why that could not be seen. */
async function rewind(session: Session, manifest: GameManifest): Promise<{ fault?: string; unseen?: string }> {
  for (let tried = 0; tried < MOMENTS; tried += 1) {
    const start = await play(session, manifest);
    const marked = await session.mark();
    if (marked.ok) return { fault: await rewindFault(session, manifest, start) };
  }
  return { unseen: `not checked: rewinds, as the game let none of ${MOMENTS} moments be marked` };
}

async function rewindFault(session: Session, manifest: GameManifest, start: GameText): Promise<string | undefined> {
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
      const { support } = session;
      if (!support) return unchecked(OLDER_SDK);
      const faults = [...declared].flatMap(([who, names]) => {
        const missing = names.filter((name) => !support.includes(name));
        return missing.length ? [`${who} needs ${missing.join(', ')}`] : [];
      });
      const { fault, unseen } = support.includes('mark') ? await rewind(session, manifest) : {};
      const rewinds = support.includes('mark') && !unseen;
      if (fault) faults.push(`rewinds: ${fault}`);
      if (faults.length) return fail(faults.join('; '));
      if (!declared.size && !rewinds) return unchecked(unseen ?? 'the game declares nothing for the editor');
      const found = [...declared.keys(), ...(rewinds ? ['rewinds'] : [])];
      return pass([`${found.join(', ')}: all there`, ...(unseen ? [unseen] : [])].join('; '));
    });
  },
};
