import { alike, type CanvasThings } from '../tools/placed-things';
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
      <AllAlike things={things} />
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

/** Selects every thing of the kind that is selected, where there are more of them. */
function AllAlike({ things }: { things: CanvasThings }) {
  const all = alike(things);
  if (all.length <= things.selection.length) return null;
  return (
    <ButtonRow>
      <PanelButton tone="ghost" onClick={() => things.select(all)}>
        All {all.length}
      </PanelButton>
    </ButtonRow>
  );
}
