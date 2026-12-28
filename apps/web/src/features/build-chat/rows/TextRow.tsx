import { GlassChatMessage } from '../../../components/glass';
import { GlassReplyMessage } from '../../../components/glass/GlassReviewThread';
import { apiMediaProps } from '../../../lib/api/origin';
import { blobUrl } from '../../../lib/blob-url';
import { decodeReply } from '../../worker-builds/ticket-reply';
import type { StreamedChatMessage } from '../stream';

export function TextRow({ message }: { message: StreamedChatMessage }) {
  const attachments = message.attachments ?? [];
  if (!message.text && attachments.length === 0) return null;
  const reply = message.actor === 'creator' && message.text ? decodeReply(message.text) : undefined;
  const bubble = (
    <GlassChatMessage
      tone={message.actor === 'creator' ? 'self' : message.actor}
      className={`build-chat-row text ${message.actor}`}
      text={reply?.text ?? message.text}
      data-optimistic={message.optimistic || undefined}
    >
      <AttachmentNames attachments={attachments} />
    </GlassChatMessage>
  );
  return reply ? <GlassReplyMessage quote={reply.quote}>{bubble}</GlassReplyMessage> : bubble;
}

export function AttachmentNames({
  attachments = [],
  hideImages = false,
}: Pick<StreamedChatMessage, 'attachments'> & { hideImages?: boolean }) {
  if (attachments.length === 0) return null;
  const images = hideImages
    ? []
    : attachments
        .map((item) => ({ ...item, src: item.kind === 'image' ? blobUrl(item.blob_id) : undefined }))
        .filter((item): item is typeof item & { src: string } => Boolean(item.src));
  const files = attachments.filter((item) => !(item.kind === 'image' && blobUrl(item.blob_id)));
  if (images.length === 0 && files.length === 0) return null;
  return (
    <>
      {images.length > 0 && (
        <ul className="build-chat-attachments build-chat-thumbnails" data-count={images.length}>
          {images.map(({ id, name, src }) => (
            <li key={id}>
              <img {...apiMediaProps(src)} alt={name} loading="lazy" />
            </li>
          ))}
        </ul>
      )}
      {files.length > 0 && (
        <ul className="build-chat-attachments build-chat-files">
          {files.map(({ id, name, blob_id }) => {
            const href = blobUrl(blob_id);
            return (
              <li key={id}>
                {href ? (
                  <a className="build-chat-file" href={href} target="_blank" rel="noopener noreferrer">
                    {name}
                  </a>
                ) : (
                  <span>{name}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
