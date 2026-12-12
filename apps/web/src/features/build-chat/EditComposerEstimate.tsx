import { useEffect, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { defineComposer, type AiurComposer as ComposerElement } from '@aiur/conversation';
import { MemberEstimate } from '@ogm/contracts/browser';
import { GlassComposerCost } from '../../components/glass/GlassComposerCost';
import costCss from '../../components/glass/glass-composer-cost.css?inline';
import { api } from '../../lib/api/client';
import { EDIT_JOB_COMPLEXITY } from './edit';

const ESTIMATE_MAX_AGE_MS = 30_000;
const estimateNumber = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

type Quote = { cost: string; left?: string; inBudgetUnits: boolean };

function estimateQuote(estimate: MemberEstimate): Quote | undefined {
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
  const balanceUnit = rangePercent !== null || remainingPercent > 0 ? '%' : '';
  return {
    cost,
    left: overBalance ? `${estimateNumber.format(remainingPercent)}${balanceUnit}` : undefined,
    inBudgetUnits,
  };
}

export function EditComposerEstimate({
  composerRef,
  gameId,
  reading,
}: {
  composerRef: RefObject<ComposerElement | null>;
  gameId: string;
  reading: 'inline' | 'stacked';
}) {
  const [quote, setQuote] = useState<Quote>();
  const [mounts, setMounts] = useState<{ chip: HTMLElement; warning: HTMLElement }>();

  useEffect(() => {
    defineComposer();
    const composer = composerRef.current;
    const root = composer?.shadowRoot;
    const input = root?.querySelector<HTMLTextAreaElement>('[part="input"]');
    const actions = root?.querySelector('[part="actions"]');
    const send = root?.querySelector('[part="send"]');
    if (!composer || !root || !input || !actions || !send) return;

    // The pinned composer has no slots. Mount in its existing card and action row without changing the vendor.
    const style = document.createElement('style');
    style.textContent = costCss + (reading === 'inline' ? '\n.glass-composer-cost { order: 5; }' : '');
    const chip = document.createElement('span');
    const warning = document.createElement('div');
    chip.style.display = warning.style.display = 'contents';
    root.append(style);
    actions.before(warning);
    send.before(chip);
    setMounts({ chip, warning });

    let draftRequest: { controller?: AbortController; at: number } | undefined;
    let refreshTimer: number | undefined;
    let inputWidth: number | undefined;

    const updateEstimate = (expired = false) => {
      const hasVisibleDraft =
        composer.value.trim() !== '' &&
        !composer.hasAttribute('data-recording') &&
        !composer.hasAttribute('data-voice-live') &&
        !document.hidden &&
        !composer.closest('[inert], [hidden]') &&
        composer.checkVisibility?.() !== false;
      if (!hasVisibleDraft) {
        if (!draftRequest) return;
        window.clearTimeout(refreshTimer);
        draftRequest.controller?.abort();
        draftRequest = undefined;
        setQuote(undefined);
        return;
      }
      const at = performance.now();
      if (!expired && draftRequest && at - draftRequest.at < ESTIMATE_MAX_AGE_MS) return;
      draftRequest?.controller?.abort();
      if (draftRequest) setQuote(undefined);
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
          if (draftRequest?.controller === controller) draftRequest = { at };
        });
    };

    const syncDraft = () => updateEstimate();
    const observer = new MutationObserver(syncDraft);
    observer.observe(composer, { attributes: true, attributeFilter: ['data-recording', 'data-voice-live'] });
    // The asset catalogue keeps the editor mounted and marks its underlay inert without resizing it.
    for (let parent = composer.parentElement; parent; parent = parent.parentElement) {
      observer.observe(parent, { attributes: true, attributeFilter: ['inert', 'hidden'] });
    }
    // Successful sends clear the vendor's value programmatically before re-enabling its send control.
    observer.observe(send, { attributes: true, attributeFilter: ['disabled'] });
    const resize =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(([entry]) => {
            const width = entry?.contentRect.width;
            if (width === undefined || inputWidth === width) return;
            const visibilityChanged = width === 0 || !inputWidth;
            inputWidth = width;
            if (visibilityChanged) syncDraft();
            // The vendor resizes on text changes. A quote can also change the width available to the draft.
            input.style.height = 'auto';
            if (input.scrollHeight) input.style.height = `${input.scrollHeight}px`;
          });
    resize?.observe(input);
    input.addEventListener('input', syncDraft);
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
      input.removeEventListener('focus', syncDraft);
      document.removeEventListener('visibilitychange', syncDraft);
      window.removeEventListener('focus', syncDraft);
      composer.removeEventListener('aiur-send', syncDraft);
      style.remove();
      chip.remove();
      warning.remove();
    };
  }, [composerRef, gameId, reading]);

  if (!mounts) return null;
  return (
    <>
      {quote &&
        createPortal(
          <GlassComposerCost cost={quote.cost} over={quote.left !== undefined} inBudgetUnits={quote.inBudgetUnits} />,
          mounts.chip,
        )}
      {createPortal(
        <GlassComposerCost
          variant="warning"
          quote={quote?.left === undefined ? undefined : { ...quote, left: quote.left }}
        />,
        mounts.warning,
      )}
    </>
  );
}
