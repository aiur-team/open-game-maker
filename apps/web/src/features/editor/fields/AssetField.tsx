import { Fragment, useRef, useState } from 'react';

import type { EditorField } from '@ogm/contracts/browser';

import { useAllowlist } from '../../../components/asset-browser/use-allowlist';
import { GlassBoardButton } from '../../../components/glass';
import { clipTitle } from '../../../components/glass/catalogue/clip-title';
import { nameFromId, ownName, slotPicks, type SlotPick } from '../asset-slots';
import { EditorIcon, useEditorShell } from '../shell';
import { SlotBrowser } from '../SlotBrowser';
import { fieldContext } from './field-context';

/**
 * A catalogue pick, or for a `list` field several. A button opens the asset browser to fill it. Without a pick the game
 * plays its own.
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
  const slot = fieldContext(field, value);
  const picks = slotPicks(slot);
  const [opener, setOpener] = useState<HTMLButtonElement>();
  const close = () => setOpener(undefined);
  // Without edit access the browser closes, and stays closed when that comes back.
  if (opener && disabled) close();
  const buttons = useRef<HTMLDivElement>(null);
  const known = useAllowlist(gameId, picks.length > 0).data?.assets;
  const nameOf = ({ id, clip }: SlotPick) =>
    clip === undefined
      ? (ownName(slot.control, id) ?? known?.find((entry) => entry.id === id)?.asset?.title ?? nameFromId(id))
      : clipTitle(clip);

  function remove(index: number) {
    // This button goes away, so a keyboard or a controller goes on from the first one.
    buttons.current?.querySelector('button')?.focus();
    const rest = picks.filter((_, at) => at !== index);
    // A list without picks is no value at all, as one pick taken away is.
    onChange(rest.length ? rest : undefined);
  }
  const slots = field.list || !picks.length ? [...picks, undefined] : picks;
  // Where the field has a value of its own, such as a setting, its Reset brings that back.
  const removable = field.list || field.default === undefined;
  return (
    <div className="tags" ref={buttons}>
      {slots.map((pick, index) => (
        <Fragment key={index}>
          <GlassBoardButton
            className="gb"
            disabled={disabled}
            aria-label={`${field.label}: ${pick ? nameOf(pick) : 'choose'}`}
            onClick={(event) => setOpener(event.currentTarget)}
          >
            <span>{pick ? nameOf(pick) : 'Choose'}</span>
          </GlassBoardButton>
          {pick && removable ? (
            <GlassBoardButton
              className="gb round"
              disabled={disabled}
              aria-label={`Remove ${nameOf(pick)}`}
              onClick={() => remove(index)}
            >
              <EditorIcon name="minus" size={18} stroke={2.4} />
            </GlassBoardButton>
          ) : null}
        </Fragment>
      ))}
      {opener && !editor.suspendEditorPortals ? (
        <SlotBrowser
          slot={slot}
          gameId={gameId}
          game={editor.game}
          opener={opener}
          onClose={close}
          onPick={(_, next) => {
            onChange(next);
            close();
          }}
        />
      ) : null}
    </div>
  );
}
