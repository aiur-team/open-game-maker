import { alike, newGroup, type CanvasThings, type PlacedThing } from '../tools/placed-things';
import { isGroup } from '../tools/thing-names';
import { ButtonRow, PanelButton } from '../settings/ButtonRow';
import { Action } from './Action';

/** What can be done to several things at once (prototypes/ui/editor-select-many, picture "several"). */
export function SeveralProperties({ things }: { things: CanvasThings }) {
  const { disabled, selection } = things;
  const placed = selection.flatMap((id) => things.thing(id) ?? []);
  const locked = placed.every(({ thing }) => thing.locked);
  return (
    <div className="set">
      {things.error ? <p role="alert">{things.error}</p> : null}
      <Together things={things} placed={placed} />
      <ButtonRow>
        <Action icon="duplicate" disabled={disabled} onClick={() => things.copy(selection)}>
          Copy
        </Action>
        <Action
          icon={locked ? 'unlock' : 'lock'}
          aria-pressed={locked}
          disabled={disabled}
          onClick={() => things.set(selection, { thing: { locked: locked ? undefined : true } })}
        >
          {locked ? 'Unlock' : 'Lock'}
        </Action>
        <Action icon="trash" disabled={disabled || locked} onClick={() => things.remove(selection)}>
          Delete
        </Action>
      </ButtonRow>
    </div>
  );
}

/** Selects every thing of the kind that is selected, where there are more of them, and keeps things together. */
function Together({ things, placed }: { things: CanvasThings; placed: readonly PlacedThing[] }) {
  const { disabled, selection } = things;
  const all = alike(things);
  const grouped = isGroup(placed);
  const hasMore = !grouped && all.length > selection.length;
  if (!hasMore && placed.length < 2) return null;
  return (
    <ButtonRow>
      {hasMore ? (
        <PanelButton tone="ghost" onClick={() => things.select(all)}>
          All {all.length}
        </PanelButton>
      ) : null}
      {placed.length > 1 ? (
        <PanelButton
          tone="ghost"
          disabled={disabled}
          onClick={() => things.set(selection, { thing: { group: grouped ? undefined : newGroup() } })}
        >
          {grouped ? 'Ungroup' : 'Group'}
        </PanelButton>
      ) : null}
    </ButtonRow>
  );
}
