import { useContext, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import type { AgreedScope } from '@ogm/contracts';
import { api } from '../../lib/api/client';
import { WizardMemoryContext } from '../../features/scope-chat/wizard-memory';
import { admissionRefusal, admitNewGame, type AdmissionResult } from '../../features/scope-chat/admit';
import { emptyAdjustSaveState, saveAdjustSelection } from './adjust-save';
import { saveSoundDislikes } from './sound-review';
import type { StyleChoice } from './catalog';
import type { NewGameImages } from './new-game-images';
import type { NewGameChoices } from './options';
import type { useNewGameAssetChoices } from './useNewGameAssetChoices';
import { useCreateGame } from './useCreateGame';

export type FinishNewGame = (input: {
  sessionId: string;
  scope: AgreedScope;
  attempt: number;
  start: 'now' | 'at_reset';
  retainDraft(): void;
}) => Promise<AdmissionResult>;

export function useNewGameFinish(
  choices: NewGameChoices,
  assets: ReturnType<typeof useNewGameAssetChoices>,
  adjustStyles: StyleChoice[],
  logo: NewGameImages,
) {
  const navigate = useNavigate();
  const memory = useContext(WizardMemoryContext);
  const ensureGame = useCreateGame();
  const settledDislikes = useRef(new Set<string>());
  const adjustSaveState = useRef(emptyAdjustSaveState());
  const [finishing, setFinishing] = useState(false);
  const finishInFlight = useRef<Promise<AdmissionResult> | null>(null);
  const finishOnce: FinishNewGame = async ({ sessionId, scope, attempt, start, retainDraft }) => {
    retainDraft();
    let gameId: string;
    const { title, revision: draftRevision } = scope;
    const logoSelection = await logo.finishSelection(title);
    try {
      gameId = await ensureGame(choices, { title, logo: logoSelection, draftId: sessionId, draftRevision });
      const inventory = Object.keys(assets.adjust.asset).map((id) => ({ id, packId: '', setIds: [] }));
      await saveAdjustSelection(gameId, assets.adjust, inventory, api, adjustSaveState.current, adjustStyles);
      if (Object.values(assets.ratings).some(({ kind, categoryPath }) => kind === 'avoid' && !categoryPath)) {
        await saveSoundDislikes(gameId, assets.lockReviews(), settledDislikes.current);
      }
    } catch (error) {
      const refusal = admissionRefusal(error);
      if (refusal) return refusal;
      throw error;
    }
    await api(`/game-drafts/${encodeURIComponent(sessionId)}/attach-game`, {
      method: 'POST',
      reauthenticate: true,
      json: { gameId },
    });
    await api(`/game-drafts/${encodeURIComponent(sessionId)}/complete`, { method: 'POST', reauthenticate: true });
    const result = await admitNewGame(
      { gameId, sessionId, scope, attempt, start },
      { request: api, navigate: () => undefined },
    );
    if (result.kind === 'accepted') {
      memory.forget();
      navigate(`/games?spotlight=${encodeURIComponent(gameId)}`);
    }
    return result;
  };
  const finish: FinishNewGame = (input) => {
    if (finishInFlight.current) return finishInFlight.current;
    setFinishing(true);
    const pending = finishOnce(input).finally(() => {
      finishInFlight.current = null;
      setFinishing(false);
    });
    finishInFlight.current = pending;
    return pending;
  };
  return { finishing, finish };
}
