import { useEffect, useRef, useState, type FormEvent } from 'react';

import { Icon } from '../../components/Icon';
import { MenuRing } from '../../components/MenuCircle';
import { GlassButton, GlassOrb, GlassTextarea } from '../../components/glass/Glass';
import { LimitReachedSheet } from '../energy/LimitReached';
import { sendReport } from './send';
import './bug.css';

export function BugButton({ open, onToggle }: { open: boolean; onToggle(): void }) {
  return (
    <GlassOrb
      className="menu-circle"
      aria-label="Report a problem"
      aria-expanded={open}
      aria-controls="bug-sheet"
      onClick={onToggle}
    >
      <MenuRing />
      <Icon name="bug" />
    </GlassOrb>
  );
}

export type BugDraft = ReturnType<typeof useBugDraft>;

// The draft lives with the menu, not the sheet, so switching to another circle mid-send keeps the text and the result.
export function useBugDraft() {
  const [text, setText] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'failed'>('idle');
  const [energyReset, setEnergyReset] = useState<string>();
  const [savedReport, setSavedReport] = useState('');
  return { text, setText, state, setState, energyReset, setEnergyReset, savedReport, setSavedReport };
}

export function BugSheet({ draft, close }: { draft: BugDraft; close(): void }) {
  const { text, setText, state, setState, energyReset, setEnergyReset, savedReport, setSavedReport } = draft;
  const resetRef = useRef(energyReset);
  resetRef.current = energyReset;
  useEffect(
    () => () => {
      if (resetRef.current !== undefined) setEnergyReset(undefined);
    },
    [setEnergyReset],
  );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setState('sending');
    const sent = text.trim();
    try {
      const result = await sendReport({ text: sent || undefined });
      setText('');
      if ('pendingBudget' in result && result.pendingBudget) {
        setSavedReport(sent);
        setEnergyReset(result.resetsAt ?? '');
        setState('idle');
        return;
      }
      setEnergyReset(undefined);
      setState('idle');
      close();
    } catch {
      setState('failed');
    }
  };

  // Out of Minerals: the report is kept and its fix starts after the reset (#2255).
  const game = /^\/g\/([^/]+)/u.exec(window.location.pathname)?.[1];
  const editUrl = game ? `/g/${game}?mode=edit` : undefined;
  const limitSheet = energyReset ? (
    <LimitReachedSheet
      resetsAt={energyReset}
      request={savedReport || undefined}
      onEditByHand={
        editUrl
          ? () => {
              setEnergyReset(undefined);
              close();
              if (`${window.location.pathname}${window.location.search}` !== editUrl) window.location.assign(editUrl);
            }
          : undefined
      }
      onClose={() => {
        setEnergyReset(undefined);
        close();
      }}
    />
  ) : null;

  return (
    <form id="bug-sheet" className="bug-sheet" aria-label="Report a problem" onSubmit={submit}>
      {limitSheet}
      {energyReset === '' ? <p role="status">Report saved. The interim edit limit is exhausted.</p> : null}
      <GlassTextarea
        aria-label="What went wrong?"
        aria-invalid={state === 'failed'}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setEnergyReset(undefined);
        }}
        rows={4}
        autoFocus
      />
      <div className="bug-actions">
        <GlassOrb size="sm" aria-label="Close" onClick={close}>
          <Icon name="close" />
        </GlassOrb>
        <GlassButton tone="go" type="submit" disabled={state === 'sending'}>
          Send
        </GlassButton>
      </div>
    </form>
  );
}
