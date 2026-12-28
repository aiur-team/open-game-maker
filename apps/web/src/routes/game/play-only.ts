import { useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router';

/** Someone who may play a game but not open its editor or its pages goes to the game instead of an empty screen. */
export function usePlayOnly(gameId: string, playOnly: boolean) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  useEffect(() => {
    if (!playOnly) return;
    const next = new URLSearchParams(searchParams);
    next.set('mode', 'play');
    void navigate({ pathname: `/g/${encodeURIComponent(gameId)}`, search: `?${next}` }, { replace: true });
  }, [gameId, navigate, playOnly, searchParams]);
}
