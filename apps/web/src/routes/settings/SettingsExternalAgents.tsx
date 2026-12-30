import { useState } from 'react';

import { Icon } from '../../components/Icon';
import { GlassButton, GlassDialog, GlassMenuItem } from '../../components/glass';
import { useAgents } from '../../lib/api/agents';
import { useCapability } from '../../lib/api/capability';
import { realRole } from '../../lib/api/view-as';
import { AccessKeyDialog } from './AccessKeyDialog';
import { CopyText } from './CopyText';

/** What a person gives an agent of their own. Without a public site the page is read from this app. */
export function externalAgentSentence(siteOrigin: string | undefined, appOrigin: string): string {
  const page = siteOrigin ? `${siteOrigin}/agent` : `${appOrigin}/agent.md`;
  return `Read ${page} and build a game with me on ${new URL(appOrigin).host}.`;
}

/** One paste is enough for an agent to start: the same sentence, and the key with the command that stores it. */
export const withAccessKey = (sentence: string, key: string) =>
  `${sentence} Sign in with gm login --key and this access key: ${key}`;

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
  const { agents } = useAgents();
  const [withKey, setWithKey] = useState(false);
  const sentence = externalAgentSentence(import.meta.env.VITE_SITE_ORIGIN, window.location.origin);
  if (withKey) return <AccessKeyDialog textFor={(key) => withAccessKey(sentence, key)} onClose={onClose} />;
  return (
    <GlassDialog
      className="settings-device-confirm"
      backdropClassName="settings-device-scrim"
      title="External agent support"
      closeOnBackdrop
      onClose={onClose}
    >
      <CopyText text={sentence}>
        {agents.data?.available && (
          <GlassButton tone="ghost" onClick={() => setWithKey(true)}>
            Copy with key
          </GlassButton>
        )}
      </CopyText>
    </GlassDialog>
  );
}
