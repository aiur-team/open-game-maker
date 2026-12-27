import type { DesignDoc, EditorCommand } from '@ogm/contracts/browser';

import type { PanelChange } from './panel-changes';
import type { EditorSessionState } from './session';
import { createEntityIntent, createIntent, deleteEntityIntent, type EditorIntent } from './transactions';

const LABEL = 'Reverted tuning';

/** Put panel changes back: to the version players have when it is of this build (`live`), else to the build. */
export async function revertPanel(state: EditorSessionState, changes: readonly PanelChange[], live?: DesignDoc) {
  const commands = changes.flatMap(({ resets }) => resets);
  const baseValues = Object.assign({}, ...changes.map((change) => change.baseValues)) as Record<string, unknown>;
  const structural = changes.flatMap((change) => (change.structural ? [change.structural] : []));
  const groups = structural.filter(
    (group, index) => structural.findIndex((other) => other.prefab === group.prefab) === index,
  );
  if (groups.length > 0 && !live) {
    const resets = commands.filter(
      (command): command is Extract<EditorCommand, { op: 'reset' }> => command.op === 'reset',
    );
    return state.resetInstances({ groups, resets });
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
  if (values.length) step(createIntent(doc, values, LABEL, { baseValues }));
  if (intents.length === 1) return state.submit(intents[0]!);
  if (intents.length) return state.commitStroke(intents, LABEL);
}
