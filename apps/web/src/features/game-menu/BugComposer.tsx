import { useEffect, useRef, useState, type FormEvent, type Ref } from 'react';

import { GlassButton, GlassChatMessage, GlassInput, GlassOrb, GlassTag } from '../../components/glass';
import { Icon } from '../../components/Icon';
import type { ReplayRecord } from '@gm/host';
import { openConversation } from '../build-chat/conversation';
import './game-menu.css';

export type BugCapture = { label: string; image: string; fallback?: boolean };
export type BugReplay = ReplayRecord;
/** `attempt` names one bug: a retry sends the same one, so it never files twice. */
export type FileBug = (
  text: string,
  log: string,
  attempt: string,
  captures?: BugCapture[],
  replay?: BugReplay,
) => Promise<{ jobId?: string }>;

type Sent = { text: string; jobId?: string };

/**
 * File a bug from the play menu (#1326): the host's log rides along, the creator describes the issue, and after it is
 * sent they can keep talking to the agent that took it or close.
 */
export function BugComposer({
  backRef,
  log,
  fileBug,
  captureStills,
  captureReplay,
  onBack,
}: {
  backRef?: Ref<HTMLButtonElement>;
  log?: string;
  fileBug: FileBug;
  captureStills?(): Promise<BugCapture[]>;
  captureReplay?(): Promise<BugReplay | undefined>;
  onBack(): void;
}) {
  const [draft, setDraft] = useState('');
  const [state, setState] = useState<'compose' | 'sending' | 'failed' | 'sent'>('compose');
  const [sent, setSent] = useState<Sent>();
  const attempt = useRef<string>('');
  const [bugId] = useState(() => crypto.randomUUID());
  const [captures, setCaptures] = useState<BugCapture[]>([]);
  const [captureIncomplete, setCaptureIncomplete] = useState(false);
  const [capturePending, setCapturePending] = useState(Boolean(captureStills));
  const captureRequest = useRef<Promise<[BugCapture[], BugReplay | undefined]> | undefined>(undefined);

  useEffect(() => {
    let current = true;
    setCapturePending(Boolean(captureStills));
    const request = Promise.all([
      captureStills ? captureStills().catch(() => []) : Promise.resolve([]),
      captureReplay ? captureReplay().catch(() => undefined) : Promise.resolve(undefined),
    ]);
    captureRequest.current = request;
    void request.then(([result]) => {
      if (current && captureRequest.current === request) {
        setCaptures(result);
        if (captureStills) setCaptureIncomplete(result.length < 3);
        setCapturePending(false);
      }
    });
    return () => {
      current = false;
    };
  }, [captureReplay, captureStills]);

  const send = async (text: string) => {
    attempt.current = text;
    setSent({ text });
    setState('sending');
    try {
      const [stills, replay] = (await captureRequest.current) ?? [captures, undefined];
      const result = replay
        ? await fileBug(text, log ?? '', bugId, stills, replay)
        : await fileBug(text, log ?? '', bugId, stills);
      if (attempt.current !== text) return;
      setSent({ text, jobId: result.jobId });
      setState('sent');
      setDraft('');
    } catch {
      if (attempt.current === text) setState('failed');
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (text && state === 'compose') void send(text);
  };
  const logKb = log === undefined ? undefined : Math.max(1, Math.round(new Blob([log]).size / 1024));

  return (
    <>
      <div className="game-menu-head is-back">
        <GlassOrb ref={backRef} aria-label="Back" onClick={onBack}>
          <Icon name="caretLeft" />
        </GlassOrb>
        <h2>File a bug</h2>
      </div>
      <div className="game-menu-thread" aria-live="polite">
        {sent ? (
          <GlassChatMessage tone="self" failed={state === 'failed'}>
            {sent.text}
            {logKb !== undefined && (
              <GlassTag className="game-menu-attach">
                <Icon name="paperclip" />
                game.log
              </GlassTag>
            )}
          </GlassChatMessage>
        ) : null}
        {state === 'failed' && sent ? (
          <div className="game-menu-stat">
            Not sent
            <GlassButton tone="ghost" size="sm" onClick={() => void send(sent.text)}>
              Retry
            </GlassButton>
          </div>
        ) : null}
        {state === 'sending' ? (
          <div className="game-menu-typing" role="status" aria-label="Sending">
            <i />
            <i />
            <i />
          </div>
        ) : null}
      </div>
      {state === 'sent' ? (
        <div className="game-menu-choice">
          {sent?.jobId ? (
            <GlassButton
              block
              onClick={() => {
                openConversation(sent.jobId!);
                onBack();
              }}
            >
              Keep talking to the agent
            </GlassButton>
          ) : null}
          <GlassButton tone="go" block onClick={onBack}>
            Close
          </GlassButton>
        </div>
      ) : null}
      {state === 'compose' ? (
        <>
          {captures.length > 0 ? (
            <div className="game-menu-captures" aria-label="Recent game screenshots">
              {captures.map(({ label, image }) => (
                <figure key={label}>
                  <img src={image} alt={`Game screenshot ${label}`} />
                  <figcaption>{label}</figcaption>
                </figure>
              ))}
            </div>
          ) : null}
          {captureIncomplete ? <p role="status">Some recent screenshots could not be captured.</p> : null}
          {capturePending ? <p role="status">Preparing recent screenshots…</p> : null}
          {logKb !== undefined && (
            <div className="game-menu-chips">
              <GlassTag>
                <Icon name="paperclip" />
                <span>
                  game.log <small>{logKb} KB</small>
                </span>
              </GlassTag>
            </div>
          )}
          <form className="game-menu-comp" onSubmit={submit}>
            <GlassInput
              type="text"
              placeholder="Describe the issue"
              aria-label="Describe the issue"
              value={draft}
              maxLength={2000}
              autoFocus
              onChange={(event) => setDraft(event.target.value)}
            />
            <GlassOrb type="submit" tone="go" aria-label="Send" disabled={!draft.trim() || capturePending}>
              <Icon name="send" />
            </GlassOrb>
          </form>
        </>
      ) : null}
    </>
  );
}
