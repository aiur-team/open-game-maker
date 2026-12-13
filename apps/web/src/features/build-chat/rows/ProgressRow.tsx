import { GlassChatStep } from '../../../components/glass';
import type { StreamedChatMessage } from '../stream';

export function ProgressRow({ message, editor }: { message: StreamedChatMessage; editor?: boolean }) {
  if (!message.text) return null;
  return editor ? (
    <GlassChatStep state="reported">{message.text}</GlassChatStep>
  ) : (
    <p className="build-chat-row progress">{message.text}</p>
  );
}
