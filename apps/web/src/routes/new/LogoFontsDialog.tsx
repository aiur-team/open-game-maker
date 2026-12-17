import { useId, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { GlassButton, GlassDialog, GlassField, GlassSelect } from '../../components/glass';
import { fetchFontAssets, groupFontAssets, selectFontGroup } from './font-catalog';
import type { LogoFontFeedback } from './new-game-logo';

export function LogoFontsDialog({
  value,
  onClose,
  onAttach,
}: {
  value: LogoFontFeedback;
  onClose(): void;
  onAttach(fonts: LogoFontFeedback): void;
}) {
  const id = useId();
  const fonts = useQuery({
    queryKey: ['catalog', 'fonts', true],
    queryFn: ({ signal }) => fetchFontAssets(signal),
    retry: false,
  });
  const choices = useMemo(
    () =>
      groupFontAssets(fonts.data ?? []).flatMap((group) => {
        const face = selectFontGroup(group);
        return face ? [{ id: face.assetId, label: group.family, pack: group.pack.title }] : [];
      }),
    [fonts.data],
  );
  const [selection, setSelection] = useState({ like: value.like?.id ?? '', dislike: value.dislike?.id ?? '' });
  const selectable = (id: string) => {
    const choice = choices.find((font) => font.id === id);
    return choice && { id: choice.id, label: choice.label };
  };
  const family = (label?: string) => label?.trim().toLowerCase();
  return (
    <GlassDialog
      title="Fonts from the catalogue"
      className="new-logo-font-dialog"
      backdropClassName="new-logo-font-scrim"
      inline
      onClose={onClose}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onAttach({ like: selectable(selection.like), dislike: selectable(selection.dislike) });
        }}
      >
        {fonts.isPending && <p role="status">Loading fonts…</p>}
        {fonts.isError && (
          <p role="alert">
            Fonts are unavailable.{' '}
            <GlassButton size="sm" onClick={() => void fonts.refetch()}>
              Retry
            </GlassButton>
          </p>
        )}
        {fonts.isSuccess && choices.length === 0 && <p role="status">No usable fonts are available.</p>}
        {(['like', 'dislike'] as const).map((preference) => {
          const opposite = selectable(selection[preference === 'like' ? 'dislike' : 'like']);
          return (
            <GlassField key={preference} id={`${id}-${preference}`} label={preference === 'like' ? 'Like' : 'Dislike'}>
              <GlassSelect
                id={`${id}-${preference}`}
                value={selection[preference]}
                disabled={choices.length === 0}
                onChange={(event) => setSelection({ ...selection, [preference]: event.target.value })}
              >
                <option value="">None</option>
                {choices.map(({ id, label, pack }) => (
                  <option key={id} value={id} disabled={family(label) === family(opposite?.label)}>
                    {label}
                    {choices.some((other) => other.id !== id && other.label === label) ? ` (${pack})` : ''}
                  </option>
                ))}
              </GlassSelect>
            </GlassField>
          );
        })}
        <div className="new-logo-font-actions">
          <GlassButton material="catalogue" onClick={onClose}>
            Cancel
          </GlassButton>
          <GlassButton type="submit" tone="info" glow={false} disabled={!fonts.isSuccess}>
            Add to chat
          </GlassButton>
        </div>
      </form>
    </GlassDialog>
  );
}
