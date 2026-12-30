import { useMutation, useQueryClient } from '@tanstack/react-query';

import { GlassSegmented } from '../../../components/glass';
import { Icon } from '../../../components/Icon';
import { api } from '../../../lib/api/client';
import { PlayableIcon } from './VersionIcon';

type Visibility = 'private' | 'soon' | 'live';
const VISIBILITY = [
  {
    value: 'private',
    icon: <Icon name="eyeOff" />,
    label: 'Private',
    /* Without preserveVisibility the server lists a coming-soon game as it releases it. */
    change: { visibility: 'private', releaseState: 'released', preserveVisibility: true },
  },
  {
    value: 'soon',
    icon: <Icon name="eye" />,
    label: 'Soon',
    change: { releaseState: 'coming_soon', preserveVisibility: true },
  },
  {
    value: 'live',
    icon: <PlayableIcon />,
    label: 'Playable',
    change: { visibility: 'listed', releaseState: 'released' },
  },
] as const;

export function WhoCanPlay({
  gameId,
  game,
  owner,
}: {
  gameId: string;
  game: { releaseState?: string; visibility?: string };
  /** Whoever lacks the owner's rights may still show or hide the Soon card. */
  owner: boolean;
}) {
  const queryClient = useQueryClient();
  const change = useMutation({
    mutationFn: (json: object) => api(`/games/${encodeURIComponent(gameId)}`, { method: 'PATCH', json }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['game', gameId] }),
        queryClient.invalidateQueries({ queryKey: ['games'] }),
      ]),
  });
  const current: Visibility =
    game.releaseState === 'coming_soon' ? 'soon' : game.visibility === 'listed' ? 'live' : 'private';
  return (
    <>
      <div className="mf-vis">
        <GlassSegmented
          label="Who can play"
          value={current}
          disabled={change.isPending}
          options={VISIBILITY.map(({ value, icon, label }) => ({
            value,
            label: (
              <>
                {icon}
                {label}
              </>
            ),
            disabled: value !== 'soon' && !owner,
          }))}
          onValueChange={(value) => {
            const option = VISIBILITY.find((item) => item.value === value)!;
            if (current !== option.value) change.mutate(option.change);
            /* Their only way back out of Soon is pressing it again. */
            else if (option.value === 'soon' && !owner)
              change.mutate({ releaseState: 'released', preserveVisibility: true });
          }}
        />
      </div>
      {change.isError ? <p role="alert">Couldn’t change who can play.</p> : null}
    </>
  );
}
