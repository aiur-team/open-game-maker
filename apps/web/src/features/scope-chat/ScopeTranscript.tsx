import { GlassButton, GlassChatMessage, GlassChatStep } from '../../components/glass';
import { Fragment } from 'react';
import { ScopeQuickReply, ScopeSuggestions } from './ScopeQuickReply';
import type { useScopeSession } from './useScopeSession';

export function ScopeTranscript({
  scopeSession,
  canAnswerCommands,
  failed,
  suggestionBusy,
  suggestionsDisabled,
  onSuggestion,
}: {
  scopeSession: ReturnType<typeof useScopeSession>;
  canAnswerCommands: boolean;
  failed: boolean;
  suggestionBusy: boolean;
  suggestionsDisabled: boolean;
  onSuggestion(text: string): Promise<void>;
}) {
  const latest = scopeSession.turns.at(-1)?.id;
  return (
    <>
      {scopeSession.turns.map(({ id, text, who, quickReply, suggestions }) =>
        quickReply ? (
          <ScopeQuickReply
            key={id}
            id={id}
            canAnswer={canAnswerCommands}
            onAnswer={scopeSession.confirmQuickReply}
            {...quickReply}
          />
        ) : (
          <Fragment key={id}>
            <GlassChatMessage
              className={`talk-message msg ${who === 'you' ? 'me' : 'a'}`}
              tone={who === 'you' ? 'self' : 'agent'}
            >
              {text}
            </GlassChatMessage>
            {id === latest &&
            who === 'builder' &&
            suggestions?.length &&
            !failed &&
            !scopeSession.thinking &&
            !scopeSession.frozen &&
            !suggestionsDisabled ? (
              <ScopeSuggestions suggestions={suggestions} onChoose={onSuggestion} disabled={suggestionBusy} />
            ) : null}
          </Fragment>
        ),
      )}
      {!failed && (scopeSession.status === 'connecting' || scopeSession.thinking || suggestionBusy) && (
        <GlassChatStep state="working" live role="status">
          {scopeSession.status === 'connecting' ? 'Connecting…' : 'Thinking…'}
        </GlassChatStep>
      )}
      {failed && (
        <p className="scope-error" role="alert">
          {scopeSession.status === 'reauthenticate' ? (
            <a
              href={`/signin?${new URLSearchParams({ next: `${window.location.pathname}${window.location.search}${window.location.hash}`, reauth: '1' })}`}
            >
              Sign in again
            </a>
          ) : (
            <>
              {scopeSession.error}{' '}
              <GlassButton size="sm" onClick={scopeSession.tryAgain}>
                Try again
              </GlassButton>
            </>
          )}
        </p>
      )}
    </>
  );
}
