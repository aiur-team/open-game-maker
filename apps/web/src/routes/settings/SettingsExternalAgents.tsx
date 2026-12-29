import { useEffect, useRef, useState } from 'react';

import { Icon } from '../../components/Icon';
import { GlassButton, GlassDialog, GlassMenuItem } from '../../components/glass';
import { useCapability } from '../../lib/api/capability';
import { realRole } from '../../lib/api/view-as';

/** What a person gives an agent of their own. Without a public site the page is read from this app. */
export function externalAgentSentence(siteOrigin: string | undefined, appOrigin: string): string {
  const page = siteOrigin ? `${siteOrigin}/agent` : `${appOrigin}/agent.md`;
  return `Read ${page} and build a game with me on ${new URL(appOrigin).host}.`;
}

/** For makers and admins, whether or not an agent is signed in. */
export function SettingsExternalAgents() {
  const account = useCapability();
  const [open, setOpen] = useState(false);
  if (realRole(account.data) === 'player') return null;
  return (
    <>
      <GlassMenuItem className="settings-row" onClick={() => setOpen(true)}>
        <span className="settings-icon" aria-hidden="true">
          <Icon name="agent" />
        </span>
        <span className="settings-grow">External agent support</span>
        <Icon name="caretRight" />
      </GlassMenuItem>
      {open && <ExternalAgentDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function ExternalAgentDialog({ onClose }: { onClose(): void }) {
  const [copied, setCopied] = useState(false);
  const sentenceRef = useRef<HTMLParagraphElement>(null);
  const sentence = externalAgentSentence(import.meta.env.VITE_SITE_ORIGIN, window.location.origin);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  /** Without the clipboard the sentence is selected, ready to copy by hand. */
  const select = () => {
    if (sentenceRef.current) window.getSelection()?.selectAllChildren(sentenceRef.current);
  };
  const copy = () => {
    if (!navigator.clipboard) return select();
    navigator.clipboard.writeText(sentence).then(() => setCopied(true), select);
  };
  return (
    <GlassDialog
      className="settings-device-confirm"
      backdropClassName="settings-device-scrim"
      title="External agent support"
      closeOnBackdrop
      onClose={onClose}
    >
      <p ref={sentenceRef}>{sentence}</p>
      <div className="settings-device-actions">
        <GlassButton onClick={copy}>{copied ? 'Copied' : 'Copy'}</GlassButton>
      </div>
    </GlassDialog>
  );
}
