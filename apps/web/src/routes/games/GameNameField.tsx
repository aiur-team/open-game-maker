import { useCallback, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { GlassLogoOffer } from '../../components/glass';
import { GlassInput } from '../../components/glass/Glass';
import { api } from '../../lib/api/client';
import { pushToast } from '../../lib/notify/slice';
import type { ImageChoice } from '../new/logo-thread';
import { useLogoOffer, type Renamed } from '../new/useRenamedLogo';
import type { GameSummary } from './types';

/** A new logo takes minutes, so what each game asked for is kept on this device. */
const KEY = 'ogm.renamedLogos';
const keptLogos = (): Record<string, Renamed | undefined> => {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}) as Record<string, Renamed>;
  } catch {
    return {};
  }
};

/** A game's settings: its name, and on its picture (`media`) the offer of a logo with a new name (#5212). */
export function GameNameField({
  game,
  media,
  onEscape,
}: {
  game: GameSummary;
  media: HTMLElement | null;
  onEscape(): void;
}) {
  const queryClient = useQueryClient();
  // The name and the logo are saved one after the other, in the order the maker changed them.
  const saving = {
    scope: { id: `game:${game.id}` },
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['game', game.id] }),
        queryClient.invalidateQueries({ queryKey: ['games'] }),
      ]),
  };
  const patch = (json: object) => api(`/games/${encodeURIComponent(game.id)}`, { method: 'PATCH', json });
  const rename = useMutation({
    ...saving,
    mutationFn: (title: string) => patch({ title }),
    onError: () => pushToast('Could not save the name. Try again.'),
  });
  const choose = useMutation({
    ...saving,
    mutationFn: ({ requestId, index }: ImageChoice) =>
      patch({ logo: { requestId, index, ...(old?.background ? { background: old.background } : {}) } }),
    onError: () => pushToast('Could not change the logo. Try again.'),
  });
  const title = rename.isPending ? rename.variables : game.title;
  // Only what the maker typed: a name from elsewhere shows at once and is never saved over.
  const [draft, setDraft] = useState<string>();
  const typed = draft?.trim() || title;
  const save = () => {
    setDraft(undefined);
    if (typed !== title) rename.mutate(typed);
  };

  const [kept, setKept] = useState(() => keptLogos()[game.id]);
  const store = useCallback(
    (next: (value: Renamed | undefined) => Renamed | undefined) =>
      setKept((value) => {
        const renamed = next(value);
        try {
          localStorage.setItem(KEY, JSON.stringify({ ...keptLogos(), [game.id]: renamed }));
        } catch {
          // Then only a closed page forgets the new logo.
        }
        return renamed;
      }),
    [game.id],
  );
  // Once the maker takes the new logo the game has no old one, but these settings still offer the way back.
  const [lastOld, setLastOld] = useState(game.renamedLogo);
  const old = game.renamedLogo ?? lastOld;
  if (old !== lastOld) setLastOld(old);
  const { offer } = useLogoOffer(
    old !== undefined,
    old?.look ?? {},
    { key: JSON.stringify([game.id, old?.requestId, old?.index]), title: old?.title ?? title, image: old },
    [kept, store],
  );
  const taken = choose.isPending ? choose.variables.requestId !== old?.requestId : !game.renamedLogo;
  const current = offer(title);
  // Renamed again just after taking the new logo: the next one starts from that, once the game says so.
  const shown = current?.made || !taken ? current : undefined;

  return (
    <>
      <form
        className="games-name"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <h1>
          <GlassInput
            aria-label="Name"
            maxLength={120}
            value={draft ?? title}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={save}
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return;
              event.preventDefault();
              if (draft === undefined) onEscape();
              else setDraft(undefined);
            }}
          />
        </h1>
      </form>
      {shown &&
        old &&
        media &&
        createPortal(
          <GlassLogoOffer
            old={old.url}
            renamed={shown.made?.url}
            background={game.coverUrl ?? undefined}
            working={shown.working}
            taken={taken}
            onMake={() => {
              save();
              offer(typed)?.make();
            }}
            onTake={(fresh) => {
              const image = fresh ? shown.made : old;
              if (image && fresh !== taken) choose.mutate(image);
            }}
          />,
          media,
        )}
    </>
  );
}
