import type { ControlDecl, DesignDoc, EditorCommand } from '@ogm/contracts/browser';
import { canonical, linkedChanges } from '@ogm/design-log/browser';

import type { PanelChange } from './panel-changes';
import type { EditorSessionState } from './session';
import {
  createEntityIntent,
  createIntent,
  createIntentFrom,
  deleteEntityIntent,
  type EditorIntent,
} from './transactions';

const LABEL = 'Reverted tuning';

/** Put panel changes back: to the version players have when it is of this build (`live`), else to the build. */
export async function revertPanel(
  state: EditorSessionState,
  changes: readonly PanelChange[],
  live?: DesignDoc,
  controls: readonly ControlDecl[] = [],
) {
  const commands = changes.flatMap(({ resets }) => resets);
  const baseValues = Object.assign({}, ...changes.map((change) => change.baseValues)) as Record<string, unknown>;
  const structural = changes.flatMap((change) => (change.structural ? [change.structural] : []));
  const groups = structural.filter(
    (group, index) => structural.findIndex((other) => other.prefab === group.prefab) === index,
  );
  if (groups.length > 0 && !live) {
    return state.resetInstances({
      groups,
      resets: withPartners(controls, state.doc, commands.filter(isReset), baseValues),
    });
  }
  /* The server's reset goes back to the build, which is without the things that the version added or removed. */
  const intents: EditorIntent[] = [];
  let { doc } = state;
  const step = (intent: EditorIntent) => {
    intents.push(intent);
    doc = intent.doc;
  };
  for (const id of groups.flatMap(({ entityIds }) => entityIds)) {
    const added = doc.entities[id] !== undefined;
    step(added ? deleteEntityIntent(doc, id, LABEL) : createEntityIntent(doc, live!.entities[id]!, LABEL));
  }
  const values = commands.filter(
    (command) =>
      command.op === 'invoke' || command.targets === 'global' || command.targets.every((id) => doc.entities[id]),
  );
  if (values.length)
    step(createIntentFrom(doc, (now) => withLinked(controls, now, values, baseValues), LABEL, { baseValues }));
  if (intents.length === 1) return state.submit(intents[0]!);
  if (intents.length) return state.commitStroke(intents, LABEL);
}

type Reset = Extract<EditorCommand, { op: 'reset' }>;
const isReset = (command: EditorCommand): command is Reset => command.op === 'reset';

/** The server's reset takes resets alone, so what would have to move with them goes back too. */
function withPartners(
  controls: readonly ControlDecl[],
  doc: DesignDoc,
  resets: readonly Reset[],
  baseValues: Record<string, unknown>,
): Reset[] {
  const isIn = (id: string) => resets.some(({ control }) => control === id);
  const more = withLinked(controls, doc, resets, baseValues).flatMap((command): Reset[] =>
    command.op === 'set' && !isIn(command.control)
      ? [{ op: 'reset', control: command.control, targets: 'global' }]
      : [],
  );
  if (!more.length) return [...resets];
  /* Without a value in the build they go back to their default. */
  const bases = Object.fromEntries(more.map(({ control }) => [`${control}@global`, undefined]));
  return withPartners(controls, doc, [...resets, ...more], { ...bases, ...baseValues });
}

/** The commands that put values back, and those for what these take along: a limit moves its partner also on its way back. */
function withLinked(
  controls: readonly ControlDecl[],
  doc: DesignDoc,
  commands: readonly EditorCommand[],
  baseValues: Record<string, unknown>,
): EditorCommand[] {
  const { globals } = createIntent(doc, commands, LABEL, { baseValues }).doc;
  const valueOf = (id: string) => globals[id] ?? controls.find((control) => control.id === id)?.default;
  const back = commands.flatMap((command) =>
    command.op !== 'invoke' && command.targets === 'global' ? [command.control] : [],
  );
  const linked = Object.entries(
    linkedChanges(controls, valueOf, Object.fromEntries(back.map((id) => [id, valueOf(id)]))),
  ).filter(([id, value]) => value !== undefined && canonical(value) !== canonical(valueOf(id)));
  const moved = new Set(linked.map(([id]) => id));
  return [
    ...commands.filter((command) => command.op === 'invoke' || !moved.has(command.control)),
    ...linked.map(([control, value]): EditorCommand => ({ op: 'set', control, targets: 'global', value })),
  ];
}
