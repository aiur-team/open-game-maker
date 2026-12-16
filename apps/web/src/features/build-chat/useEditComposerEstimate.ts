import { useEffect, useState, type RefObject } from 'react';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import { MemberEstimate } from '@ogm/contracts/browser';
import type { ComposerCostQuote } from '../../components/glass/GlassComposerCost';
import { api } from '../../lib/api/client';
import { EDIT_JOB_COMPLEXITY } from './edit';

const ESTIMATE_MAX_AGE_MS = 30_000;
const estimateNumber = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

export function estimateQuote(estimate: MemberEstimate): ComposerCostQuote | undefined {
  const { allowance, rangeUnits } = estimate;
  if (!allowance) return;
  const { rangePercent, overBalance, remainingPercent } = allowance;
  // Use the available unit precision when rounding makes the percentage unreliable.
  const inBudgetUnits =
    rangePercent === null || rangeUnits[1] === 0 || (overBalance && rangePercent[1] < remainingPercent);
  const [minimum, maximum] = inBudgetUnits ? rangeUnits : rangePercent;
  const low = estimateNumber.format(minimum);
  const high = estimateNumber.format(maximum);
  const shownCost = overBalance || low === high ? high : `${low}–${high}`;
  let cost = `${shownCost}${inBudgetUnits ? '' : '%'}`;
  if (maximum === 0) cost = inBudgetUnits ? 'under 0.1' : 'under 1%';
  return {
    cost,
    left: overBalance ? `${estimateNumber.format(remainingPercent)}%` : undefined,
    inBudgetUnits,
  };
}

export function useEditComposerEstimate(composerRef: RefObject<ComposerElement | null>, gameId?: string) {
  const [quote, setQuote] = useState<ComposerCostQuote>();
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    setQuote(undefined);
    setRefreshing(false);
    const composer = composerRef.current;
    const root = composer?.shadowRoot;
    const input = root?.querySelector<HTMLTextAreaElement>('[part="input"]');
    const send = root?.querySelector('[part="send"]');
    if (!gameId || !composer || !input || !send) return;

    let draftRequest: { controller?: AbortController; at: number } | undefined;
    let refreshTimer: number | undefined;

    const updateEstimate = (expired = false) => {
      const hasVisibleDraft =
        (composer.value.trim() !== '' || composer.hasAttribute('data-asset-tags')) &&
        !document.hidden &&
        !composer.closest('[inert], [hidden]') &&
        composer.checkVisibility?.() !== false;
      if (!hasVisibleDraft) {
        if (!draftRequest) return;
        window.clearTimeout(refreshTimer);
        draftRequest.controller?.abort();
        draftRequest = undefined;
        setQuote(undefined);
        setRefreshing(false);
        return;
      }
      const at = performance.now();
      if (!expired && draftRequest && at - draftRequest.at < ESTIMATE_MAX_AGE_MS) return;
      draftRequest?.controller?.abort();
      setRefreshing(true);
      const controller = new AbortController();
      draftRequest = { controller, at };
      window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => updateEstimate(true), ESTIMATE_MAX_AGE_MS);
      // Use the edit's fixed complexity without sending the unsent instruction.
      void api<unknown>('/budget/estimate', {
        method: 'POST',
        json: { gameId, summary: 'Game edit', complexity: EDIT_JOB_COMPLEXITY },
        signal: controller.signal,
      })
        .then((response) => {
          if (controller.signal.aborted) return;
          const result = MemberEstimate.safeParse(response);
          setQuote(result.success ? estimateQuote(result.data) : undefined);
        })
        .catch(() => {
          if (!controller.signal.aborted) setQuote(undefined);
        })
        .finally(() => {
          if (draftRequest?.controller !== controller) return;
          draftRequest = { at };
          setRefreshing(false);
        });
    };

    const syncDraft = () => updateEstimate();
    const observer = new MutationObserver(syncDraft);
    observer.observe(composer, {
      attributes: true,
      attributeFilter: ['data-recording', 'data-voice-live', 'data-asset-tags'],
    });
    // The asset catalogue keeps the editor mounted and marks its underlay inert without resizing it.
    for (let parent = composer.parentElement; parent; parent = parent.parentElement) {
      observer.observe(parent, { attributes: true, attributeFilter: ['inert', 'hidden'] });
    }
    // Successful sends clear the vendor's value programmatically before re-enabling its send control.
    observer.observe(send, { attributes: true, attributeFilter: ['disabled'] });
    const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(syncDraft);
    resize?.observe(composer);
    input.addEventListener('input', syncDraft);
    composer.addEventListener('input', syncDraft);
    input.addEventListener('focus', syncDraft);
    document.addEventListener('visibilitychange', syncDraft);
    window.addEventListener('focus', syncDraft);
    composer.addEventListener('aiur-send', syncDraft);
    syncDraft();
    return () => {
      window.clearTimeout(refreshTimer);
      draftRequest?.controller?.abort();
      observer.disconnect();
      resize?.disconnect();
      input.removeEventListener('input', syncDraft);
      composer.removeEventListener('input', syncDraft);
      input.removeEventListener('focus', syncDraft);
      document.removeEventListener('visibilitychange', syncDraft);
      window.removeEventListener('focus', syncDraft);
      composer.removeEventListener('aiur-send', syncDraft);
    };
  }, [composerRef, gameId]);

  return { quote, refreshing };
}
