import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';

import { MAX_EXECUTOR_THREAD_ATTACHMENTS, type ChatAttachment, type CreatorCommand } from '@ogm/contracts/browser';

import {
  GlassChatMessage,
  GlassDialog,
  GlassOrb,
  GlassPane,
  GlassPictureChoice,
  GlassPinnedNav,
} from '../../components/glass';
import { apiMediaProps, apiResourceUrl } from '../../lib/api/origin';
import { Conversation } from '../build-chat/Conversation';
import { executorAssetDraftKey } from '../build-chat/asset-draft';
import { codedError } from '../build-chat/composer-errors';
import { useChatConfirmation } from '../build-chat/useChatConfirmation';
import type { ExecutorVoicePoint, OpenExecutorVoice } from '../build-chat/voice';
import { startExecutorVoiceSession } from './voice-session';
import {
  closeThread,
  clearPointed,
  sendThreadMessage,
  setThreadDraft,
  shownText,
  threadMessages,
  uploadThreadFile,
  useThreadStore,
  type Pointed,
  type ThreadAttachment,
  type ThreadContext,
  type ThreadMedia,
  type ThreadMessage,
} from './thread';
import '../build-chat/command-card.css';
import '../build-chat/conversation-modal.css';
import './executor-thread.css';
import { Icon } from '../../components/Icon';

// Ask and Answer: the creator's thread with the Executor, over whatever screen they are on. Sends carry where
// they were; replies show their pictures, clips and sounds inline; open review Commands sit in the thread and open the
// review deck.
export function ExecutorThread({
  creatorId,
  title,
  context,
  commands,
  onOpenCommand,
}: {
  creatorId: string;
  title: string;
  context: ThreadContext;
  commands: readonly CreatorCommand[];
  onOpenCommand(command: CreatorCommand): void;
}) {
  const open = useThreadStore((state) => state.open);
  const journal = useThreadStore((state) => state.journal);
  const queued = useThreadStore((state) => state.queued);
  const local = useThreadStore((state) => state.local);
  const pointed = useThreadStore((state) => state.pointed);
  const [voicePoint, setVoicePoint] = useState<Pointed>();
  const [pendingSends, setPendingSends] = useState(0);
  const activeVoice = useRef<ReturnType<typeof startExecutorVoiceSession>>(undefined);
  const voiceTarget = useMemo(
    () => ({ kind: 'executor' as const, game_id: 'core' as const, creator_id: creatorId }),
    [creatorId],
  );
  const [cropUrl, setCropUrl] = useState<string>();
  useEffect(() => {
    if (!pointed?.crop) {
      setCropUrl(undefined);
      return;
    }
    const url = URL.createObjectURL(pointed.crop);
    setCropUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [pointed?.crop]);
  // What each upload was, by the id the composer hands back; pasted text never uploads and goes into the message.
  const uploads = useRef(new Map<string, ThreadAttachment | { text: string; name: string }>());
  const retry = useRef<{ key: string; id: string; after: number }>(undefined);
  const cropUpload = useRef<{ crop: Blob; attachment: Promise<ScreenshotAttachment> }>(undefined);
  const messages = threadMessages({ journal, queued, local });
  const confirmation = useChatConfirmation(creatorId, String(open));
  const composerRef = useRef<ComposerElement>(null);
  const initialDraft = useMemo(() => {
    const state = useThreadStore.getState();
    return open && state.owner === creatorId ? state.draft : '';
  }, [creatorId, open]);
  // Read before passive effect cleanup clears draftRef so an unsent draft survives collapsing the dialog.
  useLayoutEffect(() => {
    if (!open) return;
    const keep = () => {
      const box = composerRef.current;
      if (box) setThreadDraft(creatorId, box.value);
    };
    window.addEventListener('pagehide', keep);
    return () => {
      window.removeEventListener('pagehide', keep);
      keep();
    };
  }, [creatorId, open]);

  if (!open) return null;

  const upload = async (_thread: string, file: File, type: string): Promise<ChatAttachment> => {
    const id = `u${uploads.current.size + 1}-${crypto.randomUUID()}`;
    if (type.startsWith('image/')) {
      const { upload_id } = await uploadThreadFile(file, type);
      uploads.current.set(id, { upload_id, kind: 'image', mime_type: type });
    } else {
      uploads.current.set(id, { text: await file.text(), name: file.name });
    }
    // The composer reads only the id back.
    return { id, kind: 'image', name: file.name, mime: 'image/webp', bytes: Math.max(1, file.size) } as ChatAttachment;
  };

  const uploadCrop = async (crop: Blob): Promise<ScreenshotAttachment> => {
    if (cropUpload.current?.crop === crop) return cropUpload.current.attachment;
    const type = crop.type === 'image/png' ? 'image/png' : 'image/webp';
    const file = new File([crop], type === 'image/png' ? 'element.png' : 'element.webp', { type });
    const attachment = uploadThreadFile(file, type).then<ScreenshotAttachment>(({ upload_id }) => ({
      upload_id,
      kind: 'screenshot',
      mime_type: type,
    }));
    cropUpload.current = { crop, attachment };
    try {
      return await attachment;
    } catch (error) {
      if (cropUpload.current?.attachment === attachment) cropUpload.current = undefined;
      throw error;
    }
  };

  const consumePoint = (point: Pointed | undefined) => {
    if (!point) return;
    if (cropUpload.current?.crop === point.crop) cropUpload.current = undefined;
    if (useThreadStore.getState().pointed === point) clearPointed();
  };

  const openExecutorVoice: OpenExecutorVoice = (playback) => {
    const point = useThreadStore.getState().pointed;
    setVoicePoint(point);
    const unlockPoint = () => setVoicePoint((current) => (current === point ? undefined : current));
    const session = startExecutorVoiceSession(
      creatorId,
      async () => {
        if (!point) return undefined;
        const attachment = point.crop ? await uploadCrop(point.crop) : undefined;
        return { context: pointContext(point), ...(attachment && { attachment }) };
      },
      () => {
        consumePoint(point);
        unlockPoint();
      },
      () => {
        if (activeVoice.current === session) activeVoice.current = undefined;
        unlockPoint();
      },
      playback,
    );
    activeVoice.current = session;
    return { ...session, hasPendingPoint: () => point !== undefined && useThreadStore.getState().pointed === point };
  };

  const post = async (_thread: string, text: string, ids: string[] = []) => {
    if (pointed && pointed === voicePoint)
      throw codedError('point_in_voice', 'End the call before sending this comment as text.');
    const attachments: ThreadAttachment[] = [];
    const pasted: string[] = [];
    for (const id of ids) {
      const item = uploads.current.get(id);
      if (!item) continue;
      if ('upload_id' in item) attachments.push(item);
      else pasted.push(`${item.name}:\n${item.text}`);
    }
    const attachmentLimit = MAX_EXECUTOR_THREAD_ATTACHMENTS - (pointed?.crop ? 1 : 0);
    if (attachments.length > attachmentLimit)
      throw codedError('executor_attachments_full', 'Remove attachments before sending.');
    if (pointed?.crop) attachments.push(await uploadCrop(pointed.crop));
    const body =
      (text.length === MAX_THREAD_TEXT ? text : fit([text, ...pasted].filter(Boolean).join('\n\n'))) || 'See attached.';
    const sendContext = pointed ? pointContext(pointed) : context;
    // A retry of the same message keeps its id, so a send whose reply was lost is not delivered twice.
    const key = JSON.stringify([body, attachments, sendContext]);
    const current = useThreadStore.getState();
    if (retry.current?.key !== key)
      retry.current = { key, id: crypto.randomUUID(), after: current.owner === creatorId ? current.after : 0 };
    const attempt = retry.current;
    const voice = activeVoice.current;
    const receipt = await sendThreadMessage(creatorId, body, sendContext, attachments, attempt.id);
    setThreadDraft(creatorId, '');
    voice?.sent(receipt, attempt.after);
    if (retry.current === attempt) retry.current = undefined;
    consumePoint(pointed);
  };

  return (
    <GlassDialog
      backdropClassName="job-conversation-backdrop executor-thread-backdrop"
      title={title}
      className="conversation-dialog executor-thread"
      onClose={closeThread}
      renderHeading={(heading, id) => (
        <GlassPinnedNav className="conversation-dialog-head">
          <h2 id={id}>{heading}</h2>
        </GlassPinnedNav>
      )}
    >
      <GlassOrb className="conversation-dialog-close" size="sm" aria-label="Close" onClick={closeThread}>
        <Icon name="close" />
      </GlassOrb>
      <section className="build-chat-chat" aria-label="Executor">
        <Conversation
          confirmation={confirmation}
          beforeComposer={
            pointed ? (
              <GlassPane className="executor-thread-pointed">
                {/* Keep image presence in sync with the crop while its URL is prepared. */}
                {pointed.crop ? <img src={cropUrl} alt="" /> : null}
                <div>
                  <strong>{pointed.component}</strong>
                  <small>
                    {pointed.route} · {pointed.viewport}
                  </small>
                </div>
                <GlassOrb
                  size="sm"
                  aria-label="Remove"
                  disabled={pendingSends > 0 || pointed === voicePoint}
                  onClick={clearPointed}
                >
                  <Icon name="close" />
                </GlassOrb>
              </GlassPane>
            ) : null
          }
          composer={{
            jobId: 'executor-thread',
            draftRef: composerRef,
            initialDraft,
            assetDraftKey: executorAssetDraftKey,
            assetGame: context.game_id ? { id: context.game_id, name: title } : undefined,
            taggedMessageLimit: MAX_THREAD_TEXT,
            voiceTarget,
            openExecutorVoice,
            postText: post,
            sendDisabled: pendingSends > 0,
            onSendingChange: (sending) => setPendingSends((count) => count + (sending ? 1 : -1)),
            uploadAttachment: upload,
          }}
        >
          {messages.map((message) => (
            <ThreadRow key={message.id} message={message} />
          ))}
          {commands.map((command) => (
            <CommandCard key={command.decision_id} command={command} onOpen={() => onOpenCommand(command)} />
          ))}
        </Conversation>
      </section>
    </GlassDialog>
  );
}

type ScreenshotAttachment = NonNullable<NonNullable<ExecutorVoicePoint>['attachment']>;

function pointContext({
  route,
  component,
  label,
  viewport,
  build,
}: Pointed): NonNullable<ExecutorVoicePoint>['context'] {
  return { screen: route, element: { component, ...(label && { label }), viewport, build } };
}

// The API takes up to MAX_THREAD_TEXT characters; a long paste is cut rather than failing the whole message.
const MAX_THREAD_TEXT = 15_000;
function fit(text: string): string {
  return text.length <= MAX_THREAD_TEXT ? text : `${text.slice(0, MAX_THREAD_TEXT - 1)}…`;
}

function ThreadRow({ message }: { message: ThreadMessage }) {
  const text = shownText(message);
  const actor = message.role === 'operator' ? 'creator' : message.role === 'executor' ? 'agent' : 'system';
  const pictures = message.attachments.filter((media) => media.kind !== 'audio');
  const sounds = message.attachments.filter((media) => media.kind === 'audio');
  const unanswered = useThreadStore((state) => message.pos != null && state.waiting.includes(message.pos));
  const waiting = message.local === 'sending' || message.delivery === 'queued' || unanswered;
  return (
    <>
      {text ? (
        <GlassChatMessage
          tone={actor === 'creator' ? 'self' : actor}
          className={`build-chat-row text ${actor}`}
          text={text}
          data-waiting={waiting || undefined}
        />
      ) : null}
      {pictures.length > 0 ? (
        <div
          className={`build-chat-row media executor-thread-media ${actor}`}
          data-count={Math.min(pictures.length, 2)}
        >
          {pictures.map((media) => (
            <Picture key={media.id} media={media} />
          ))}
        </div>
      ) : null}
      {sounds.map((media) => (
        <audio
          key={media.id}
          className={`executor-thread-audio ${actor}`}
          controls
          preload="metadata"
          {...apiMediaProps(media.url)}
        />
      ))}
    </>
  );
}

function Picture({ media }: { media: ThreadMedia }) {
  return (
    <figure className="build-chat-media-frame">
      {media.kind === 'video' ? (
        <video controls muted loop playsInline preload="metadata" {...apiMediaProps(media.url)} />
      ) : (
        <a href={apiResourceUrl(media.url)} target="_blank" rel="noreferrer">
          <img alt="" {...apiMediaProps(media.url)} />
        </a>
      )}
    </figure>
  );
}

function CommandCard({ command, onOpen }: { command: CreatorCommand; onOpen(): void }) {
  const titleId = `executor-thread-command-${command.decision_id}`;
  return (
    <article className="build-chat-row command command-open" aria-labelledby={titleId}>
      <strong id={titleId}>{command.summary ?? command.title}</strong>
      <div className="build-chat-options">
        {command.options.map((option) => (
          <GlassPictureChoice
            key={option.id}
            label={option.label}
            onClick={onOpen}
            media={
              option.media && option.media.kind !== 'audio' ? (
                option.media.kind === 'video' ? (
                  <video
                    muted
                    playsInline
                    preload="metadata"
                    poster={apiResourceUrl(option.media.poster)}
                    {...apiMediaProps(option.media.url)}
                  />
                ) : (
                  <img alt="" {...apiMediaProps(option.media.url)} />
                )
              ) : undefined
            }
          />
        ))}
      </div>
    </article>
  );
}
