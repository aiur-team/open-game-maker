import { useEffect, useRef, useState, type Ref } from 'react';

import { GlassButton, GlassChatMessage, GlassOrb, GlassTag } from '../../components/glass';
import { Icon } from '../../components/Icon';
import type { ReplayRecord } from '@gm/host';
import { Conversation } from '../build-chat/Conversation';
import { openConversation } from '../build-chat/conversation';
import { REPORT_TEXT_MAX } from './file-bug';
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
  play?: { signal: AbortSignal },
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
  log: string;
  fileBug: FileBug;
  captureStills?(): Promise<BugCapture[]>;
  captureReplay?(): Promise<BugReplay | undefined>;
  onBack(): void;
}) {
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
      const result = replay ? await fileBug(text, log, bugId, stills, replay) : await fileBug(text, log, bugId, stills);
      if (attempt.current !== text) return;
      setSent({ text, jobId: result.jobId });
      setState('sent');
    } catch {
      if (attempt.current === text) setState('failed');
    }
  };
  const kb = Math.max(1, Math.round(new Blob([log]).size / 1024));

  return (
    <>
      <div className="game-menu-head is-back">
        <GlassOrb ref={backRef} aria-label="Back" onClick={onBack}>
          <Icon name="caretLeft" />
        </GlassOrb>
        <h2>File a bug</h2>
      </div>
      <Conversation
        logClassName="game-menu-thread"
        beforeComposer={
          state === 'compose' && (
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
              <div className="game-menu-chips">
                <GlassTag>
                  <Icon name="paperclip" />
                  <span>
                    game.log <small>{kb} KB</small>
                  </span>
                </GlassTag>
              </div>
            </>
          )
        }
        composer={
          state === 'compose'
            ? {
                jobId: bugId,
                placeholder: 'Describe the issue',
                attachmentsEnabled: false,
                maxLength: REPORT_TEXT_MAX,
                sendDisabled: capturePending,
                autoFocus: true,
                postText: (_bugId, text) => send(text),
              }
            : undefined
        }
      >
        {sent ? (
          <GlassChatMessage tone="self" failed={state === 'failed'}>
            {sent.text}
            <GlassTag className="game-menu-attach">
              <Icon name="paperclip" />
              game.log
            </GlassTag>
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
      </Conversation>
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
    </>
  );
}
