import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { VoiceTarget } from '@ogm/contracts';
import { Dictation } from '@ogm/voice-client';

import { connectDictation } from '../build-chat/voice';

export function useBugDictation(target: VoiceTarget | undefined, append: (text: string) => void) {
  const dictation = useMemo(
    () =>
      target && Dictation.isSupported()
        ? new Dictation({ connection: () => connectDictation(target, { registerBriefing: false }) })
        : undefined,
    [target],
  );
  const [state, setState] = useState<'idle' | 'listening' | 'transcribing'>('idle');
  const [partial, setPartial] = useState('');
  const lastPartial = useRef('');
  const [level, setLevel] = useState(0);
  const [error, setError] = useState('');
  const appendRef = useRef(append);
  appendRef.current = append;
  const reset = useCallback((keepPartial = false) => {
    if (keepPartial && lastPartial.current) appendRef.current(lastPartial.current);
    lastPartial.current = '';
    setState('idle');
    setPartial('');
    setLevel(0);
  }, []);

  useEffect(() => {
    reset(true);
    if (!dictation) return;
    const offLevel = dictation.on('level', setLevel);
    const offTranscript = dictation.on('transcript', (transcript) => {
      if (transcript.kind === 'partial') {
        lastPartial.current = transcript.text;
        setPartial(transcript.text);
      } else {
        appendRef.current(transcript.text);
        reset();
      }
    });
    const offError = dictation.on('error', (failure) => {
      setError(failure.message);
      reset(true);
    });
    const stopWhenHidden = () => {
      if (document.visibilityState !== 'hidden') return;
      dictation.cancel();
      reset(true);
    };
    document.addEventListener('visibilitychange', stopWhenHidden);
    return () => {
      document.removeEventListener('visibilitychange', stopWhenHidden);
      offLevel();
      offTranscript();
      offError();
      dictation.cancel();
    };
  }, [dictation, reset]);

  return {
    available: Boolean(dictation),
    state,
    partial,
    level,
    error,
    start() {
      if (state !== 'idle' || !dictation) return;
      setError('');
      setState('listening');
      dictation.pressStart();
    },
    stop() {
      if (state !== 'listening') return;
      setState('transcribing');
      dictation?.pressEnd();
    },
    switchToTyping() {
      dictation?.cancel();
      reset(true);
    },
  };
}
