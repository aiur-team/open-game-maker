import { useCallback, useState } from 'react';

import type { EditorField } from '@ogm/contracts/browser';

import { GlassBoardButton, type EditorAssetSelection } from '../../../components/glass';
import { editorAssetCatalogueUrl } from '../asset-picker-navigation';
import { EditorAssetPicker, useEditorAssets } from '../EditorAssetPicker';
import { EditorAssetPickerOverlay, useCloseWhenAssetSlotUnavailable } from '../EditorAssetPickerOverlay';
import { readable } from '../hd2d/controls';
import { useEditorShell } from '../shell';
import { fieldContext } from './field-context';

const isPick = (value: unknown): value is EditorAssetSelection =>
  typeof value === 'object' && value !== null && 'id' in value && typeof value.id === 'string';

/**
 * A catalogue pick, or for a `list` field several. A button opens the editor's asset picker on one of them; Undo there
 * takes the pick away again, and without one the game plays its own.
 */
export function AssetField({
  field,
  value,
  onChange,
  disabled,
}: {
  field: Extract<EditorField, { kind: 'asset' }>;
  value: unknown;
  onChange(value: unknown): void;
  disabled?: boolean;
}) {
  const { gameId, editor } = useEditorShell();
  const { session, onCatalogueNavigate, editorSearch = '', suspendEditorPortals = false } = editor;
  const picks = (field.list && Array.isArray(value) ? value : [value]).filter(isPick);
  const [open, setOpen] = useState<{ index: number; opener: HTMLButtonElement }>();
  const close = useCallback(() => setOpen(undefined), []);
  useCloseWhenAssetSlotUnavailable(suspendEditorPortals ? undefined : open?.opener, close);
  const known = useEditorAssets(gameId, picks.length > 0).data?.assets;
  const nameOf = ({ id, clip }: EditorAssetSelection) =>
    clip === undefined
      ? (known?.find((entry) => entry.id === id)?.asset?.title ??
        readable(id.slice(id.lastIndexOf('/') + 1).replace(/@.*$/u, '')))
      : readable(clip);

  /* A list without picks is no value at all, as one pick taken away is. */
  const swap = (index: number, pick?: EditorAssetSelection) => {
    const next = [...picks.slice(0, index), ...(pick ? [pick] : []), ...picks.slice(index + 1)];
    onChange(field.list && next.length ? next : next[0]);
    close();
  };
  const slots = field.list || !picks.length ? [...picks, undefined] : picks;
  const context = open && fieldContext(field, picks[open.index] ?? { id: '' });
  return (
    <div className="tags">
      {slots.map((pick, index) => (
        <GlassBoardButton
          key={index}
          className="gb"
          disabled={disabled}
          aria-label={`${field.label}: ${pick ? nameOf(pick) : 'choose'}`}
          onClick={(event) => setOpen({ index, opener: event.currentTarget })}
        >
          <span>{pick ? nameOf(pick) : 'Choose'}</span>
        </GlassBoardButton>
      ))}
      {open && context && !suspendEditorPortals ? (
        <EditorAssetPickerOverlay opener={open.opener} host={document.body} onClose={close}>
          <EditorAssetPicker
            gameId={gameId}
            context={context}
            addDisabled={!onCatalogueNavigate || session.ephemeral || session.saved !== 'saved'}
            onAdd={() => onCatalogueNavigate?.(editorAssetCatalogueUrl(gameId, context, undefined, editorSearch))}
            onUndo={() => swap(open.index)}
            onSwap={(pick) => swap(open.index, pick)}
          />
        </EditorAssetPickerOverlay>
      ) : null}
    </div>
  );
}
