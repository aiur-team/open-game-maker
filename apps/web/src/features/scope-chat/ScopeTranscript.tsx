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
  confirming,
  planReady,
  onSignIn,
}: {
  scopeSession: ReturnType<typeof useScopeSession>;
  canAnswerCommands: boolean;
  failed: boolean;
  suggestionBusy: boolean;
  suggestionsDisabled: boolean;
  onSuggestion(text: string): Promise<void>;
  /** The chat's sign-in step is open. */
  confirming: boolean;
  /** Make the plan is offered under the chat. */
  planReady: boolean;
  onSignIn(): void;
}) {
  const latest = scopeSession.turns.at(-1);
  // NewGameChat.dc.html `.msg.sys`: after the last message, above its quick replies.
  const saved = planReady && (
    <GlassChatMessage className="msg sys" tone="system">
      Your conversation is saved. Choose Make the plan when you are ready.
    </GlassChatMessage>
  );
  return (
    <>
      {scopeSession.turns.map(({ id, text, who, spoken, quickReply, suggestions }) =>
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
              text={text}
              spoken={spoken}
            />
            {id === latest?.id && saved}
            {id === latest?.id &&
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
      {latest?.quickReply && saved}
      {!failed && !confirming && (scopeSession.status === 'connecting' || scopeSession.thinking || suggestionBusy) && (
        <GlassChatStep state="working" live role="status">
          {scopeSession.status === 'connecting' ? 'Connecting…' : 'Thinking…'}
        </GlassChatStep>
      )}
      {failed && !confirming && (
        <p className="scope-error" role="alert">
          {scopeSession.status === 'reauthenticate' ? (
            <GlassButton size="sm" onClick={onSignIn}>
              Sign in again
            </GlassButton>
          ) : (
            <>
              {scopeSession.error}
              {scopeSession.status === 'limited' ? null : (
                <>
                  {' '}
                  <GlassButton size="sm" onClick={scopeSession.tryAgain}>
                    Try again
                  </GlassButton>
                </>
              )}
            </>
          )}
        </p>
      )}
    </>
  );
}
