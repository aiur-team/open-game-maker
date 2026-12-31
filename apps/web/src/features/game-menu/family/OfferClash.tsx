import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { GlassButton } from '../../../components/glass';
import { refusal } from '../../../lib/api/client';
import { retryMerge, undoMerge, useClashingOffers, type ClashingOffer } from '../../../routes/game/merge/api';
import { mergeErrorMessage, withLease } from '../../../routes/game/merge/use-merge';

/** The merged offers whose files clash with newer code of the game: until its owner settles that, nothing goes on. */
export function OfferClashes({ gameId, owner }: { gameId: string; owner: boolean }) {
  const offers = useClashingOffers(gameId, owner).data ?? [];
  const [kept, setKept] = useState<string[]>();
  return (
    <>
      {offers.map((offer) => (
        <OfferClash key={offer.planId} gameId={gameId} offer={offer} onUndone={setKept} />
      ))}
      {kept?.length ? (
        <p className="mf-note" role="status">
          Not as before the merge, because of other changes: {kept.join(', ')}
        </p>
      ) : null}
    </>
  );
}

function OfferClash({
  gameId,
  offer: { planId, targetBranchId: target, version, files },
  onUndone,
}: {
  gameId: string;
  offer: ClashingOffer;
  onUndone(kept: string[] | undefined): void;
}) {
  const queries = useQueryClient();
  const [work, setWork] = useState<'undo' | 'retry'>();
  const [error, setError] = useState<string>();
  const run = async (kind: 'undo' | 'retry', action: () => Promise<string | undefined>) => {
    setWork(kind);
    setError(undefined);
    try {
      setError(await action());
    } catch (reason) {
      setError(refusal(reason, 'target_moved') ? 'The game changed just now. Try again.' : mergeErrorMessage(reason));
    }
    await queries.invalidateQueries({ queryKey: ['game', gameId] });
    setWork(undefined);
  };
  const retry = async () => {
    const { carries } = await retryMerge(gameId, target, planId);
    return carries?.clashes ? 'It still clashes.' : undefined;
  };
  const undo = async () => {
    const { kept } = await withLease(gameId, target, (lease) => undoMerge(gameId, target, planId, lease));
    onUndone(kept);
    return undefined;
  };
  return (
    <div role="alert">
      <p>
        The game’s code changed where the offer in {version} changes it too: {files.join(', ')}. Undo the merge, or
        change the game’s code and try again. Until then no release and no other offer can go on.
      </p>
      {error ? <p>{error}</p> : null}
      <div className="mf-version-acts">
        <GlassButton material="canvas" size="sm" disabled={work !== undefined} onClick={() => void run('undo', undo)}>
          {work === 'undo' ? 'Undoing…' : 'Undo the merge'}
        </GlassButton>
        <GlassButton material="canvas" size="sm" disabled={work !== undefined} onClick={() => void run('retry', retry)}>
          {work === 'retry' ? 'Trying…' : 'Try again'}
        </GlassButton>
      </div>
    </div>
  );
}
