import { GlassButton, GlassChatMessage, GlassChatStep } from '../../components/glass';
import { ScopeQuickReply } from './ScopeQuickReply';
import type { useScopeSession } from './useScopeSession';

export function ScopeTranscript({
  scopeSession,
  canAnswerCommands,
  planReady,
  failed,
}: {
  scopeSession: ReturnType<typeof useScopeSession>;
  canAnswerCommands: boolean;
  planReady: boolean;
  failed: boolean;
}) {
  return (
    <>
      {scopeSession.turns.map(({ id, text, who, quickReply }) =>
        quickReply ? (
          <ScopeQuickReply
            key={id}
            id={id}
            canAnswer={canAnswerCommands}
            onAnswer={scopeSession.confirmQuickReply}
            {...quickReply}
          />
        ) : (
          <GlassChatMessage
            className={`talk-message msg ${who === 'you' ? 'me' : 'a'}`}
            key={id}
            tone={who === 'you' ? 'self' : 'agent'}
          >
            {text}
          </GlassChatMessage>
        ),
      )}
      {!failed && (scopeSession.status === 'connecting' || scopeSession.thinking) && (
        <GlassChatStep state="working" live role="status">
          {scopeSession.status === 'connecting' ? 'Connecting…' : 'Thinking…'}
        </GlassChatStep>
      )}
      {planReady && (
        <GlassChatMessage className="msg sys" tone="system">
          Your conversation is saved. Choose Make the plan when you are ready.
        </GlassChatMessage>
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
