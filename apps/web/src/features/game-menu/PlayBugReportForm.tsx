import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { VoiceTarget } from '@ogm/contracts';

import { GlassButton, GlassChatMessage, GlassInput, GlassOrb, GlassTag } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { ReportCaptureRejected } from '../bug-report/send';
import { openConversation } from '../build-chat/conversation';
import { keptCaptures, type BugCapture, type BugReplay, type FileBug } from './bug-capture';
import { useBugDictation } from './use-bug-dictation';
import './game-menu.css';
import './bug-report-sheet.css';

type Report = { text: string; jobId?: string; submittedCaptures?: BugCapture[] };
type DictationOwner = { gameId: string; creatorId: string };

const CAPTURE_NAMES: Readonly<Record<string, string>> = {
  Now: 'now',
  '−5 s': '5 seconds ago',
  '−10 s': '10 seconds ago',
};
const WAVE_HEIGHTS = [8, 20, 32, 14, 26, 10, 22, 12];

export function PlayBugReportForm({
  gameTitle,
  version,
  privateIssue,
  errorCount = 0,
  dictationOwner,
  log,
  fileBug,
  captureStills,
  captureReplay,
  onBack,
  dismissedRef,
}: {
  gameTitle?: string;
  version?: string;
  privateIssue?: boolean;
  errorCount?: number;
  dictationOwner?: DictationOwner;
  log: string;
  fileBug: FileBug;
  captureStills?(): Promise<BugCapture[]>;
  captureReplay?(): Promise<BugReplay | undefined>;
  onBack(): void;
  /** When given, the sheet leaving stops a report in flight only after an explicit dismissal, not a remount. */
  dismissedRef?: { current: boolean };
}) {
  const [draft, setDraft] = useState('');
  const [typing, setTyping] = useState(false);
  const [state, setState] = useState<'compose' | 'sending' | 'failed' | 'sent'>('compose');
  const [sent, setSent] = useState<Report>();
  const submission = useRef<AbortController | null>(null);
  const sendingStatus = useRef<HTMLParagraphElement>(null);
  const [bugId] = useState(() => crypto.randomUUID());
  const [captures, setCaptures] = useState<BugCapture[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [capturePending, setCapturePending] = useState(Boolean(captureStills));
  const replayRequest = useRef<Promise<BugReplay | undefined> | undefined>(undefined);
  const dictationTarget = useMemo<VoiceTarget | undefined>(
    () =>
      dictationOwner && {
        kind: 'edit',
        game_id: dictationOwner.gameId,
        creator_id: dictationOwner.creatorId,
        session_id: bugId,
      },
    [bugId, dictationOwner],
  );
  const voice = useBugDictation(dictationTarget, (text) => {
    setDraft((current) => [current.trim(), text.trim()].filter(Boolean).join(' ').slice(0, 2000));
    setTyping(true);
  });
  const focusDialogOnControlRemoval = useCallback((entry: HTMLElement | null) => {
    if (!entry) return;
    return () => {
      if (entry.contains(document.activeElement)) entry.closest<HTMLElement>('.play-bug-sheet')?.focus();
    };
  }, []);

  useLayoutEffect(
    () => () => {
      if (!dismissedRef || dismissedRef.current) submission.current?.abort();
    },
    [dismissedRef],
  );

  useEffect(() => {
    replayRequest.current = captureReplay?.().catch(() => undefined);
    if (!captureStills) {
      setCaptures([]);
      setSelected(new Set());
      setCapturePending(false);
      return;
    }

    let current = true;
    setCapturePending(true);
    void captureStills()
      .catch(() => [])
      .then((result) => {
        if (!current) return;
        setCaptures(result);
        setSelected(new Set(result.filter(({ label }) => label !== '−10 s').map(({ label }) => label)));
        setCapturePending(false);
      });
    return () => {
      current = false;
    };
  }, [captureReplay, captureStills]);

  useEffect(() => {
    if (state === 'sending') sendingStatus.current?.closest<HTMLElement>('.play-bug-sheet')?.focus();
  }, [state]);

  const submittedCaptures = sent?.submittedCaptures;
  const displayedCaptures = captureStills ? (submittedCaptures ?? captures) : [];
  const waitingForCaptures = Boolean(captureStills && !submittedCaptures && capturePending);
  const send = async (text: string, retryCaptures?: BugCapture[]) => {
    if (submission.current || waitingForCaptures || (!captureStills && retryCaptures?.length)) return;
    const request = new AbortController();
    const included = retryCaptures ?? keptCaptures(displayedCaptures, selected);
    submission.current = request;
    setSent({ text, submittedCaptures: included });
    setState('sending');
    try {
      const replay = await replayRequest.current;
      if (request.signal.aborted) return;
      const result = await fileBug(text, log, bugId, included, replay, { signal: request.signal });
      if (request.signal.aborted) return;
      setSent({ text, jobId: result.jobId, submittedCaptures: included });
      setState('sent');
    } catch (error) {
      if (!request.signal.aborted) {
        // If a request may have been stored, retry its original payload. The same key cannot change its captures.
        setSent({
          text,
          submittedCaptures: retryCaptures ?? (error instanceof ReportCaptureRejected ? undefined : included),
        });
        setState('failed');
      }
    } finally {
      submission.current = null;
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (text && state === 'compose' && voice.state === 'idle') void send(text);
  };
  const toggleCapture = (label: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  };

  return (
    <>
      <div className="play-bug-evidence">
        {displayedCaptures.length > 0 && (
          <div
            ref={focusDialogOnControlRemoval}
            className="play-bug-stills"
            role="group"
            aria-label="Recent game screenshots"
          >
            {displayedCaptures.map(({ label, image }) => (
              <GlassButton
                key={label}
                shape="screenshot"
                aria-pressed={Boolean(submittedCaptures) || selected.has(label)}
                aria-label={`Screenshot ${CAPTURE_NAMES[label] ?? label}`}
                disabled={submittedCaptures !== undefined}
                onClick={() => toggleCapture(label)}
              >
                <img src={image} alt={`Game screenshot ${label}`} />
                <b>{label === 'Now' ? 'now' : label}</b>
              </GlassButton>
            ))}
          </div>
        )}
        {waitingForCaptures && (
          <p className="play-bug-status" role="status">
            Preparing recent screenshots…
          </p>
        )}
        {captureStills && !submittedCaptures && !waitingForCaptures && captures.length < 3 && (
          <p className="play-bug-status" role="status">
            Some recent screenshots could not be captured.
          </p>
        )}
        <div className="play-bug-tags">
          {gameTitle && <GlassTag>{version ? `${gameTitle} · ${version}` : gameTitle}</GlassTag>}
          {errorCount > 0 && (
            <GlassTag tone="danger">
              {errorCount} {errorCount === 1 ? 'error' : 'errors'}
            </GlassTag>
          )}
          {log && <GlassTag title="game.log">Logs</GlassTag>}
          {privateIssue && (
            <GlassTag>
              <svg
                viewBox="0 0 24 24"
                width="14"
                height="14"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <rect x="5" y="11" width="14" height="10" rx="2" />
                <path d="M8 11V8a4 4 0 0 1 8 0v3" />
              </svg>
              Private issue
            </GlassTag>
          )}
        </div>
      </div>
      <div className="play-bug-thread" aria-live="polite">
        {sent && (
          <GlassChatMessage tone="self" failed={state !== 'sent'}>
            {sent.text}
          </GlassChatMessage>
        )}
        {voice.partial && (
          <GlassChatMessage tone="self" failed>
            {[draft.trim(), voice.partial].filter(Boolean).join(' ')}
          </GlassChatMessage>
        )}
        {state === 'failed' && sent && (
          <div className="game-menu-stat">
            {submittedCaptures ? 'Delivery unconfirmed' : 'Not sent'}
            <GlassButton
              tone="ghost"
              size="sm"
              autoFocus
              aria-disabled={waitingForCaptures || (!captureStills && Boolean(submittedCaptures?.length))}
              onClick={() => void send(sent.text, submittedCaptures)}
            >
              Retry
            </GlassButton>
          </div>
        )}
        {state === 'sending' && (
          <p ref={sendingStatus} className="play-bug-status" role="status">
            Sending…
          </p>
        )}
        {voice.state === 'listening' && (
          <p className="play-bug-status" role="status">
            Listening…
          </p>
        )}
        {voice.state === 'transcribing' && (
          <p className="play-bug-status" role="status">
            Transcribing…
          </p>
        )}
        {voice.error && (
          <p className="play-bug-status" role="alert">
            {voice.error}
          </p>
        )}
      </div>
      {state === 'sent' && (
        <div className="game-menu-choice">
          {sent?.jobId && (
            <GlassButton
              block
              onClick={() => {
                openConversation(sent.jobId!);
                onBack();
              }}
            >
              Keep talking to the agent
            </GlassButton>
          )}
          <GlassButton tone="go" block autoFocus onClick={onBack}>
            Close
          </GlassButton>
        </div>
      )}
      {state === 'compose' &&
        (voice.state === 'idle' && (typing || !voice.available) ? (
          <form className="play-bug-entry" onFocus={() => setTyping(true)} onSubmit={submit}>
            <GlassInput
              type="text"
              placeholder="Describe the issue"
              aria-label="Describe the issue"
              value={draft}
              maxLength={2000}
              autoFocus={typing}
              onChange={(event) => setDraft(event.target.value)}
            />
            {voice.available && (
              <GlassOrb ref={focusDialogOnControlRemoval} aria-label="Dictate" onClick={voice.start}>
                <Icon name="mic" />
              </GlassOrb>
            )}
            <GlassOrb type="submit" tone="go" aria-label="Send" disabled={!draft.trim() || waitingForCaptures}>
              <Icon name="send" />
            </GlassOrb>
          </form>
        ) : (
          <div ref={focusDialogOnControlRemoval} className="play-bug-entry">
            <span className="play-bug-wave" aria-hidden="true">
              {WAVE_HEIGHTS.map((height, index) => (
                <i key={index} style={{ height: Math.max(4, height * voice.level) }} />
              ))}
            </span>
            <GlassOrb
              size="lg"
              tone={voice.state === 'listening' ? 'danger' : 'glass'}
              aria-label={voice.state === 'listening' ? 'Stop talking' : 'Dictate'}
              aria-disabled={voice.state === 'transcribing'}
              autoFocus={voice.state === 'listening'}
              onClick={voice.state === 'listening' ? voice.stop : voice.start}
            >
              {voice.state === 'listening' ? (
                <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                  <rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" />
                </svg>
              ) : (
                <Icon name="mic" />
              )}
            </GlassOrb>
            <GlassOrb
              size="lg"
              aria-label="Type instead"
              onClick={() => {
                voice.switchToTyping();
                setTyping(true);
              }}
            >
              <svg
                viewBox="0 0 24 24"
                width="22"
                height="22"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="3" y="6" width="18" height="12" rx="2" />
                <path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10" />
              </svg>
            </GlassOrb>
          </div>
        ))}
    </>
  );
}
