import { useId, useRef, useState } from 'react';
import type { ChatCommand } from '@ogm/contracts';

import { GlassButton, GlassChatMessage } from '../../components/glass';
import { useChatAnswer } from '../build-chat/commands';

export function ScopeSuggestions({
  suggestions,
  onChoose,
  disabled,
}: {
  suggestions: readonly string[];
  onChoose(text: string): Promise<void>;
  disabled: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const choose = async (text: string) => {
    setFailed(false);
    try {
      await onChoose(text);
    } catch {
      setFailed(true);
    }
  };
  return (
    <>
      <div className="talk-replies" role="group" aria-label="Suggested replies">
        {suggestions.map((text) => (
          <GlassButton
            key={text}
            className="qr"
            tone="glassy"
            accent="create"
            size="sm"
            disabled={disabled}
            onClick={() => void choose(text)}
          >
            {text}
          </GlassButton>
        ))}
      </div>
      {failed && (
        <GlassChatMessage tone="system" role="alert">
          Your answer could not be sent. Try again.
        </GlassChatMessage>
      )}
    </>
  );
}

export function ScopeQuickReply({
  id,
  jobId,
  command,
  canAnswer,
  onAnswer,
}: {
  id: string;
  jobId: string;
  command: ChatCommand;
  canAnswer: boolean;
  onAnswer(jobId: string, id: string, optionId: string): void;
}) {
  const label = useId();
  const sending = useRef(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const answerCommand = useChatAnswer();
  const selected = command.status === 'answered' ? command.option_id : undefined;
  const selectedLabel = command.options.find((option) => option.id === selected)?.label;

  const answer = async (optionId: string) => {
    if (sending.current) return;
    sending.current = true;
    setPending(true);
    setFailed(false);
    try {
      await answerCommand(jobId, id, optionId, command.version);
      onAnswer(jobId, id, optionId);
    } catch {
      setFailed(true);
    } finally {
      sending.current = false;
      setPending(false);
    }
  };

  return (
    <>
      <GlassChatMessage className="talk-message msg a" tone="agent" id={label}>
        {command.question}
      </GlassChatMessage>
      {canAnswer && command.status === 'open' && command.decision_id ? (
        <div className="talk-replies" role="group" aria-labelledby={label}>
          {command.options.map((option) => (
            <GlassButton
              key={option.id}
              className="qr"
              tone="glassy"
              accent="create"
              size="sm"
              disabled={pending}
              onClick={() => void answer(option.id)}
            >
              {option.label}
            </GlassButton>
          ))}
        </div>
      ) : null}
      {canAnswer && failed && command.status === 'open' && (
        <GlassChatMessage tone="system" role="alert">
          Your answer could not be sent. Try again.
        </GlassChatMessage>
      )}
      {selectedLabel && (
        <GlassChatMessage className="talk-message msg me" tone="self">
          {selectedLabel}
        </GlassChatMessage>
      )}
    </>
  );
}
