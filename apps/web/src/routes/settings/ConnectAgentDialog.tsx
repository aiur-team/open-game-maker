import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';

import { GlassButton, GlassField, GlassInput } from '../../components/glass';
import { ChatSignIn } from '../../features/build-chat/ChatSignIn';
import { needsChatConfirmation } from '../../features/build-chat/useChatConfirmation';
import { agentsQueryKey, createAgentKey, useAgents } from '../../lib/api/agents';
import { ApiError } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import { SettingsSheet } from './SettingsSheet';
import { useCopyText } from './useCopyText';

/**
 * Starts the copy in the tap itself, before the text is there: Safari refuses a later one. False when nothing was
 * copied, for whatever reason.
 */
async function copyWhenReady(text: Promise<string>): Promise<boolean> {
  try {
    const item = text.then((value) => new Blob([value], { type: 'text/plain' }));
    item.catch(() => undefined);
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': item })]);
    return true;
  } catch {
    return text
      .then((value) => navigator.clipboard.writeText(value))
      .then(
        () => true,
        () => false,
      );
  }
}

function failure(error: unknown): string {
  if (error instanceof ApiError && error.status === 429) return 'Too many keys. Try again in an hour.';
  if (error instanceof ApiError && error.status === 400) return 'Use another name.';
  return 'Could not create the key. Try again.';
}

/** What a person gives an agent of their own. Without a public site the page is read from this app. */
export function externalAgentSentence(siteOrigin: string | undefined, appOrigin: string): string {
  const page = siteOrigin ? `${siteOrigin}/agent` : `${appOrigin}/agent.md`;
  return `Read ${page} and build a game with me on ${new URL(appOrigin).host}.`;
}

/** One paste is enough for an agent to start: the same sentence, and the key with the command that stores it. */
export const withAccessKey = (sentence: string, key: string) =>
  `${sentence} Sign in with gm login --key and this access key: ${key}`;

/**
 * Brings a person's own agent here (#4733): the sentence to give it, alone or with an access key (#4768), or a key alone.
 * A key is shown once. It is in this dialog's state alone, never in a query or mutation cache, so closing drops it.
 */
export function ConnectAgentDialog({ onClose }: { onClose(): void }) {
  const { agents } = useAgents();
  const { data: session } = useSession();
  const queryClient = useQueryClient();
  const nameId = useId();
  const formId = useId();
  const [name, setName] = useState('My agent');
  const [step, setStep] = useState<'name' | 'busy' | 'confirm'>('name');
  const [error, setError] = useState('');
  const [made, setMade] = useState<{ text: string; copied: boolean }>();
  const keyText = useRef((key: string) => key);
  const userId = session?.user.id;
  const sentence = externalAgentSentence(import.meta.env.VITE_SITE_ORIGIN, window.location.origin);
  const { textRef, copy, word } = useCopyText(made?.text ?? sentence, made?.copied);
  const madeCopy = useRef<HTMLSpanElement>(null);
  // The key takes the place of the button that had the focus.
  const isMade = made !== undefined;
  useEffect(() => {
    if (isMade) madeCopy.current?.querySelector('button')?.focus();
  }, [isMade]);

  async function create() {
    if (!userId) return;
    setError('');
    setStep('busy');
    const text = createAgentKey(name, userId).then(({ token }) => keyText.current(token));
    const copied = copyWhenReady(text);
    try {
      const value = await text;
      // At once: the browser may still be asking whether the page may copy, and the key exists already.
      setMade({ text: value, copied: false });
      void copied.then((done) => done && setMade({ text: value, copied: true }));
      void queryClient.invalidateQueries({ queryKey: agentsQueryKey(userId) });
    } catch (caught) {
      if (needsChatConfirmation(caught)) return setStep('confirm');
      setError(failure(caught));
      setStep('name');
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const only = (event.nativeEvent as SubmitEvent).submitter?.dataset.only !== undefined;
    keyText.current = only ? (key) => key : (key) => withAccessKey(sentence, key);
    void create();
  }

  const actions = made ? (
    <>
      <span ref={madeCopy}>
        <GlassButton onClick={copy}>{word}</GlassButton>
      </span>
      <GlassButton tone="ghost" onClick={onClose}>
        Done
      </GlassButton>
    </>
  ) : (
    step !== 'confirm' &&
    agents.data?.available && (
      <>
        <GlassButton type="submit" form={formId} disabled={step === 'busy'}>
          Copy with key
        </GlassButton>
        <GlassButton type="submit" form={formId} data-only disabled={step === 'busy'}>
          Only the key
        </GlassButton>
      </>
    )
  );
  return (
    <SettingsSheet
      title="Connect an agent"
      closeOnBackdrop={!made && step === 'name'}
      onClose={() => {
        if (step !== 'busy' || made) onClose();
      }}
      actions={actions}
    >
      {made ? (
        <>
          <p>Shown once. Give it to your agent only.</p>
          <p ref={textRef}>{made.text}</p>
        </>
      ) : step === 'confirm' && userId ? (
        <ChatSignIn
          viewerId={userId}
          sends={false}
          onFinish={(confirmed) => {
            if (confirmed) void create();
            else setStep('name');
          }}
        />
      ) : (
        <>
          <div className="settings-copy">
            <p ref={textRef}>{sentence}</p>
            <GlassButton onClick={copy}>{word}</GlassButton>
          </div>
          {agents.data?.available && (
            <form className="settings-column" id={formId} onSubmit={submit}>
              <GlassField id={nameId} label="Key name" error={error}>
                <GlassInput
                  id={nameId}
                  required
                  maxLength={60}
                  autoComplete="off"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </GlassField>
              <p>An agent with this key can do everything you can.</p>
            </form>
          )}
        </>
      )}
    </SettingsSheet>
  );
}
