import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dictation } from '@ogm/voice-client';
import { connectDictation } from '../../features/build-chat/voice';

const TRANSCRIPTION_TIMEOUT_MS = 10_000;
const TRANSCRIPTION_ERROR = 'Dictation did not finish. Check your microphone or type your note.';

export function useReviewDictation(
  gameId: string,
  creatorId: string | undefined,
  onTranscript: (text: string) => void,
) {
  const [sessionId] = useState(() => crypto.randomUUID());
  const [phase, setPhase] = useState<'idle' | 'recording' | 'transcribing'>('idle');
  const [error, setError] = useState('');
  const transcript = useRef(onTranscript);
  transcript.current = onTranscript;
  const heard = useRef('');
  const finish = useCallback(() => {
    if (heard.current) transcript.current(heard.current);
    heard.current = '';
    setPhase('idle');
  }, []);
  const dictation = useMemo(
    () =>
      creatorId && Dictation.isSupported()
        ? new Dictation({
            connection: () =>
              connectDictation({ kind: 'edit', game_id: gameId, creator_id: creatorId, session_id: sessionId }),
          })
        : undefined,
    [creatorId, gameId, sessionId],
  );

  useEffect(() => {
    if (!dictation) {
      setPhase('idle');
      return;
    }
    const offTranscript = dictation.on('transcript', ({ kind, text }) => {
      heard.current = text.trim();
      if (kind === 'final') finish();
    });
    const offError = dictation.on('error', ({ code }) => {
      // Something else took the microphone, or the page was hidden: nothing is wrong with the microphone.
      if (code !== 'dictation_interrupted') setError(TRANSCRIPTION_ERROR);
      finish();
    });
    const resetWhenHidden = () => {
      if (document.visibilityState === 'hidden') setPhase('idle');
    };
    document.addEventListener('visibilitychange', resetWhenHidden);
    return () => {
      offTranscript();
      offError();
      // Opening a picture, folding the card or leaving it ends the dictation: what was heard so far stays in the note.
      finish();
      dictation.cancel();
      document.removeEventListener('visibilitychange', resetWhenHidden);
    };
  }, [dictation, finish]);

  useEffect(() => {
    if (phase !== 'transcribing' || !dictation) return;
    const timeout = window.setTimeout(() => {
      dictation.cancel();
      setError(TRANSCRIPTION_ERROR);
      finish();
    }, TRANSCRIPTION_TIMEOUT_MS);
    return () => window.clearTimeout(timeout);
  }, [dictation, finish, phase]);

  return {
    available: dictation !== undefined,
    phase,
    error,
    toggle() {
      if (!dictation || phase === 'transcribing') return;
      if (phase === 'recording') {
        setPhase('transcribing');
        dictation.pressEnd();
      } else {
        heard.current = '';
        setError('');
        setPhase('recording');
        dictation.pressStart();
      }
    },
  };
}
