import { useQueryClient } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';

import { GlassButton, GlassDialog, GlassField, GlassInput } from '../../components/glass';
import { ChatSignIn } from '../../features/build-chat/ChatSignIn';
import { needsChatConfirmation } from '../../features/build-chat/useChatConfirmation';
import { agentsQueryKey, createAgentKey } from '../../lib/api/agents';
import { ApiError } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import { CopyText } from './CopyText';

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

/**
 * Makes an access key for an agent (#4768) and shows it once, inside the text that `textFor` puts around it. The key is
 * in this dialog's state alone, never in a query or mutation cache, so closing the dialog drops it.
 */
export function AccessKeyDialog({ textFor, onClose }: { textFor(key: string): string; onClose(): void }) {
  const { data: session } = useSession();
  const queryClient = useQueryClient();
  const nameId = useId();
  const [name, setName] = useState('My agent');
  const [step, setStep] = useState<'name' | 'busy' | 'confirm'>('name');
  const [error, setError] = useState('');
  const [made, setMade] = useState<{ text: string; copied: boolean }>();
  const userId = session?.user.id;
  if (!userId) return null;

  async function create() {
    setError('');
    setStep('busy');
    const text = createAgentKey(name, userId!).then(({ token }) => textFor(token));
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
  function submit(event: FormEvent) {
    event.preventDefault();
    void create();
  }

  return (
    <GlassDialog
      className="settings-device-confirm"
      backdropClassName="settings-device-scrim"
      title="Access key"
      onClose={() => {
        if (step !== 'busy' || made) onClose();
      }}
    >
      {made ? (
        <>
          <p>Shown once. Give it to your agent only.</p>
          <CopyText text={made.text} alreadyCopied={made.copied} focus>
            <GlassButton tone="ghost" onClick={onClose}>
              Done
            </GlassButton>
          </CopyText>
        </>
      ) : step === 'confirm' ? (
        <ChatSignIn
          viewerId={userId}
          sends={false}
          onFinish={(confirmed) => {
            if (confirmed) void create();
            else setStep('name');
          }}
        />
      ) : (
        <form className="settings-column" onSubmit={submit}>
          <GlassField id={nameId} label="Name" error={error}>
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
          <div className="settings-device-actions">
            <GlassButton tone="ghost" disabled={step === 'busy'} onClick={onClose}>
              Cancel
            </GlassButton>
            <GlassButton type="submit" disabled={step === 'busy'}>
              {step === 'busy' ? 'Creating…' : 'Create and copy'}
            </GlassButton>
          </div>
        </form>
      )}
    </GlassDialog>
  );
}
