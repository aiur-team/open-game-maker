import { useState } from 'react';

import { GlassButton } from '../../components/glass';
import { ForksTool } from '../../features/game-menu/family/ForksTool';

/** The one action on a game its viewer may fork but not play. */
export function ForkGameButton({ gameId, disabled }: { gameId: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <GlassButton tone="create" className="games-play" disabled={disabled} onClick={() => setOpen(true)}>
        Fork
      </GlassButton>
      {open && <ForksTool gameId={gameId} onBack={() => setOpen(false)} />}
    </>
  );
}
