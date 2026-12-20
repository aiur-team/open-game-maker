import { useState, type ReactNode } from 'react';
import type { ScopeChoices } from '@ogm/contracts';
import { ScopeSessionContext, useScopeSendState } from './ScopeSessionContext';
import { useScopeSession } from './useScopeSession';

/** The draft lives with the wizard, starting only when Talk first receives the choices. */
export function WizardScopeSession({ choices, children }: { choices?: ScopeChoices; children: ReactNode }) {
  const [saved, setSaved] = useState<{ key: string; choices: ScopeChoices }>();
  const key = choices && JSON.stringify(choices);
  const active = choices && key !== undefined && key !== saved?.key ? { key, choices } : saved;
  if (active !== saved) setSaved(active);
  if (!active) return children;
  // Returning with changed choices needs a fresh conversation, including its queue and plan readiness.
  return (
    <ScopeSessionOwner key={active.key} choices={active.choices}>
      {children}
    </ScopeSessionOwner>
  );
}

function ScopeSessionOwner({ choices, children }: { choices: ScopeChoices; children: ReactNode }) {
  const session = useScopeSession('new-draft', choices);
  const sendState = useScopeSendState();
  return <ScopeSessionContext.Provider value={{ ...session, ...sendState }}>{children}</ScopeSessionContext.Provider>;
}
