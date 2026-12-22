import { GlassButton, GlassChatMessage, GlassChatStep } from '../../components/glass';
import { blobUrl } from '../../lib/blob-url';

export type TicketMessage = {
  text: string;
  actor?: 'creator';
  /** A step the worker took (read, changed, tested, sent for review), shown as a done step rather than a message. */
  kind?: 'step';
  at?: string;
  pending?: boolean;
  id?: string;
  images?: { name: string; id: string }[];
};

export function TicketMessages({
  messages,
  sending,
  resend,
}: {
  messages: TicketMessage[];
  sending: boolean;
  resend(message: { text: string; id: string }): Promise<void>;
}) {
  return messages.map((message, index) =>
    message.kind === 'step' ? (
      <GlassChatStep key={message.id ?? index} state="done" className="build-chat-row step">
        {message.text}
      </GlassChatStep>
    ) : (
      <GlassChatMessage
        key={message.id ?? index}
        tone={message.actor === 'creator' ? 'self' : 'agent'}
        className={`build-chat-row text msg ${message.actor === 'creator' ? 'me' : 'a'}`}
        text={message.text}
      >
        {message.images?.map((image) => (
          <img key={image.id} className="ticket-conversation-image" src={blobUrl(image.id)} alt={image.name} />
        ))}
        {message.pending && (
          <>
            {' '}
            (delivery unconfirmed){' '}
            {message.id && (
              <GlassButton
                size="sm"
                disabled={sending}
                onClick={() => void resend({ text: message.text, id: message.id! })}
              >
                Retry
              </GlassButton>
            )}
          </>
        )}
      </GlassChatMessage>
    ),
  );
}
