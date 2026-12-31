import { useEffect, useRef, type ReactNode } from 'react';
import { LOGO_IMAGE_TYPES, type ChatAttachment } from '@ogm/contracts/browser';
import {
  GlassButton,
  GlassChatMessage,
  GlassComposerChrome,
  GlassLogoOption,
  GlassWorkingLine,
} from '../../components/glass';
import { AiurComposer } from '../../features/build-chat/AiurComposer';
import { ChatSignIn } from '../../features/build-chat/ChatSignIn';
import { useChatConfirmation } from '../../features/build-chat/useChatConfirmation';
import { LOGO_MESSAGE_LIMIT, logoImage, type LogoImage, type useNewGameLogo } from './new-game-logo';

type Thread = Pick<ReturnType<typeof useNewGameLogo>, 'title' | 'turns' | 'selected' | 'retry' | 'select'> & {
  send(value: string, image?: LogoImage): Promise<void>;
};
type Turn = Thread['turns'][number];
type DictationTarget = Parameters<typeof AiurComposer>[0]['dictationTarget'];

/**
 * The NgLogo board as approved on 2026-12-23: one image area, every image made so far side by side above one message
 * box, and no message bubbles. Each message makes or edits the image on screen; tapping an older one shows it again.
 * The Logo and Background tabs both use this.
 */
export function ImageChat({
  kind,
  model,
  preview,
  footer,
  dictationTarget,
  hidden,
}: {
  kind: 'logo' | 'background';
  model: Thread;
  preview: ReactNode;
  footer: ReactNode;
  dictationTarget: DictationTarget;
  hidden?: boolean;
}) {
  const images = useRef(new Map<string, LogoImage>());
  const keepImage = async (_jobId: string, file: File, type: string) => {
    if (!(LOGO_IMAGE_TYPES as readonly string[]).includes(type))
      throw new Error('Attach a PNG, JPEG, WebP or GIF image.');
    const id = crypto.randomUUID();
    images.current.set(id, await logoImage(file));
    return { id, kind: 'image', name: file.name || 'image', mime: 'image/webp', bytes: file.size } as ChatAttachment;
  };
  const post = (text: string, ids?: string[]) => {
    if (ids && ids.length > 1) {
      for (const id of ids) images.current.delete(id);
      throw new Error('Attach one image.');
    }
    const image = ids?.[0] ? images.current.get(ids[0]) : undefined;
    for (const id of ids ?? []) images.current.delete(id);
    return model.send(text, image);
  };
  // Only the microphone asks here: a message that needs a sign-in stays in the chat with its own Retry.
  const confirmation = useChatConfirmation(dictationTarget?.creator_id, kind);
  // Hold Send until the service has taken the last message, so repeated taps cannot spend the hourly limit.
  const queuing = model.turns.at(-1)?.status === 'sending';
  // The unsent default (turn 0) is not part of the conversation.
  const turns = model.turns.filter(({ id }) => id !== 0);
  const history = useRef<HTMLDivElement>(null);
  const version = turns.map(({ id, status, batch }) => `${id}:${status}:${batch?.options.length ?? 0}`).join(',');
  useEffect(() => {
    if (history.current) history.current.scrollTop = history.current.scrollHeight;
  }, [version]);
  // Every image so far, in order. The board has no message bubbles: only these, and what is still being made.
  const made = turns.flatMap(({ batch }) => batch?.options.map((option) => ({ ...option, batch: batch.id })) ?? []);
  const open = turns.filter(({ batch }) => !batch?.options.length);

  return (
    <div className="new-logo-layout" hidden={hidden} data-part={`${kind}-chat`}>
      {preview}
      <div className="new-logo-controls">
        <div className="new-logo-history lg-history" role="log" aria-label={`${noun[kind]} chat`} ref={history}>
          <div className="new-logo-thread thread lg-thread">
            {made.length > 0 && (
              <div className="new-logo-response lg-a" data-part={`${kind}-options`}>
                <div className={`new-logo-options ${kind === 'logo' ? 'lg-gen' : 'lg-bgs'}`}>
                  {made.map(({ index, url, batch }, position) => (
                    <GlassLogoOption
                      key={`${batch}:${index}`}
                      kind={kind}
                      logo={url}
                      label={`${noun[kind]} ${position + 1}`}
                      selected={model.selected?.index === index && model.selected.requestId === batch}
                      onSelect={() => model.select(batch, index)}
                    />
                  ))}
                </div>
              </div>
            )}
            {open.map((turn) => (
              <OpenTurn key={turn.id} kind={kind} turn={turn} model={model} />
            ))}
          </div>
        </div>
        <div className="new-logo-compose lg-compose" data-part="logo-compose">
          {confirmation.confirming && (
            <ChatSignIn viewerId={confirmation.viewerId!} sends={confirmation.sends} onFinish={confirmation.finish} />
          )}
          <GlassComposerChrome className="new-logo-composer" inert={confirmation.confirming}>
            <AiurComposer
              jobId={`new-game-${kind}`}
              placeholder={`Describe your ${kind}`}
              dictationTarget={dictationTarget}
              uploadAttachment={keepImage}
              confirmation={confirmation}
              sendDisabled={queuing || confirmation.confirming}
              maxLength={LOGO_MESSAGE_LIMIT}
              postText={(_id, text, ids) => post(text, ids)}
            />
          </GlassComposerChrome>
        </div>
        {footer}
      </div>
    </div>
  );
}

const noun = { logo: 'Logo', background: 'Background' } as const;

/** A message without an image yet: the working line, or why it failed with what was asked and Retry. */
function OpenTurn({ kind, turn, model }: { kind: 'logo' | 'background'; turn: Turn; model: Thread }) {
  if (turn.status === 'sending' || turn.status === 'pending')
    return (
      <GlassChatMessage tone="agent" className="new-logo-message">
        <GlassWorkingLine label={`Making the ${kind}`} />
      </GlassChatMessage>
    );
  if (turn.status !== 'failed') return null;
  return (
    <>
      {(turn.text || turn.image) && (
        <GlassChatMessage tone="self" className="new-logo-message lg-me">
          {turn.text && <span>{turn.text}</span>}
          {turn.image && (
            <img
              className="new-logo-attachment"
              src={`data:${turn.image.mime};base64,${turn.image.data}`}
              alt="Attached image"
            />
          )}
        </GlassChatMessage>
      )}
      <GlassChatMessage tone="agent" className="new-logo-message">
        {turn.signInRequired ? (
          <span role="status">
            <a href="/signin?reauth=1" target="_blank" rel="noopener">
              Sign in again in a new tab
            </a>
            . Return here when you’re done.
          </span>
        ) : (
          <span role="status">{failureLine(turn.reason, kind)}</span>
        )}
        <GlassButton size="sm" disabled={turn.fetching} onClick={() => model.retry(turn.id)}>
          Retry
        </GlassButton>
      </GlassChatMessage>
    </>
  );
}

function failureLine(reason: string | undefined, kind: 'logo' | 'background') {
  const lines: Record<string, string> = {
    not_configured: `${noun[kind]} images are not set up on this server.`,
    paused_by_admin: 'New images are paused by an admin. Try again later.',
    service_unavailable: 'The image service is unavailable right now.',
    hourly_limit: 'You reached the hourly image limit. Try again later.',
    daily_limit: 'The daily image limit has been reached. Try again later.',
    timed_out: `The ${kind} took too long.`,
    invalid_image: `The ${kind} came back unusable.`,
    storage_unavailable: `The ${kind} could not be saved.`,
    not_queued: 'The request could not be started.',
    not_completed: 'The request could not be completed.',
    invalid_response: 'The image service sent an invalid reply.',
    generation_failed: `The ${kind} could not be made.`,
    connection: 'Could not reach the image service. Check your connection.',
    photo_lost: 'Your photo was not sent. Attach it again.',
    not_allowed: 'Your account cannot make images. Ask an administrator for access.',
    rate_limited: 'Too many requests. Try again later.',
    sign_in: 'Sign in again to make images.',
  };
  return (reason && Object.hasOwn(lines, reason) ? lines[reason] : lines.generation_failed)!;
}
