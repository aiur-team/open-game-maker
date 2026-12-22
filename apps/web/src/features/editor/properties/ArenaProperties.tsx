import { editorSubcategories, type ArenaPlacement, type EditorCategory } from '@ogm/contracts/browser';
import { canonical } from '@ogm/design-log/browser';

import type { ArenaControls } from '../arena';
import { EditorFields, fieldDefaults } from '../fields/EditorFields';
import { ButtonRow, PanelButton } from '../settings/ButtonRow';
import { keepInputKeys } from '../settings/keys';
import { useDraft } from '../settings/use-draft';
import { useEditorShell } from '../shell';
import { PositionRow } from './PositionRow';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * A thing placed in the arena: where it stands and the fields its game declares for it (V2PlaceEdit.dc.html). On desktop
 * these sit under the cards, without buttons (V2CellarArenaDesktop.dc.html).
 */
export function ArenaProperties({
  category,
  arena,
  placement,
}: {
  category: EditorCategory;
  arena: ArenaControls;
  placement: ArenaPlacement;
}) {
  const { editor, openProperties, size } = useEditorShell();
  const { id, asset, enemy, position } = placement;
  /* An approved asset is placed under its chip, everything else under its card. */
  const chip = editorSubcategories(category).find(
    (entry) => entry.kind === 'assets' && (asset ? entry.id === enemy : entry.items?.some((item) => item.id === enemy)),
  );
  const fields = chip?.kind === 'assets' ? (chip.fields ?? []) : [];
  const saved = isRecord(placement.data) ? placement.data : {};
  /* One drag of a slider is one change to the layout, so one Undo. */
  const { draft, move, pick, row } = useDraft({
    isSaved: (next) => canonical(next) === canonical(saved),
    save: (next) => arena.update(id, { data: next }),
  });
  const data = isRecord(draft?.value) ? draft.value : saved;
  const disabled = editor.session.readOnly || !arena.available || arena.playing || arena.recoveryRequired;
  return (
    <div className="set" {...row} onKeyDown={(event) => [keepInputKeys(event), row.onKeyDown(event)]}>
      {arena.error ? <p role="alert">{arena.error}</p> : null}
      <PositionRow
        position={position}
        axes={editor.manifest.dimension === '2d' ? [0, 1] : [0, 1, 2]}
        disabled={disabled}
        onMove={(next) => arena.update(id, { position: next })}
      />
      <EditorFields
        fields={fields}
        values={data}
        disabled={disabled}
        onChange={(field, value) => {
          /* The game gets every field, so what the panel shows is what it plays. */
          const next = { ...data, ...fieldDefaults(fields, data), [field]: value };
          if (value === undefined) delete next[field];
          const kind = fields.find((entry) => entry.id === field)?.kind;
          (kind === 'slider' || kind === 'range' ? move : pick)(next);
        }}
      />
      {size === 'desktop' ? null : (
        <ButtonRow>
          <PanelButton
            tone="ghost"
            disabled={disabled}
            onClick={() => {
              arena.remove(id);
              openProperties(undefined);
            }}
          >
            Delete
          </PanelButton>
          <PanelButton tone="go" onClick={() => openProperties(undefined)}>
            Done
          </PanelButton>
        </ButtonRow>
      )}
    </div>
  );
}
