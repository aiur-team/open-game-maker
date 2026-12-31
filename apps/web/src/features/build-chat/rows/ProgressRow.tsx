import { GlassChatStep } from '../../../components/glass';
import type { StreamedChatMessage } from '../stream';

export function ProgressRow({ message }: { message: StreamedChatMessage }) {
  return message.text ? (
    <GlassChatStep state="done" className="build-chat-row step">
      {message.text}
    </GlassChatStep>
  ) : null;
}
