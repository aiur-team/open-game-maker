import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BrowserDictation, type DictationTranscript } from '@ogm/voice-client';
import { CatalogueIcon } from './CatalogueIcon';
import './catalogue.css';

export function CatalogueSearch({
  value,
  onChange,
  searchLabel = 'Search the catalogue',
  placeholder = 'Search',
  dictateLabel = 'Dictate',
  dictates = true,
  clearLabel,
  className = 'catalogue-search',
  buttonClassName = 'catalogue-dictate',
  icon = <CatalogueIcon name="search" size={20} asDrawn />,
  onClose,
}: {
  value: string;
  onChange(value: string): void;
  searchLabel?: string;
  placeholder?: string;
  dictateLabel?: string;
  /** Without words there is a microphone, unless the design has none. */
  dictates?: boolean;
  clearLabel?: string;
  className?: string;
  buttonClassName?: string;
  icon?: ReactNode;
  /** An X at the end that empties the field and closes it; the microphone stays (#5174). */
  onClose?(): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const onChangeRef = useRef(onChange);
  const acceptFinal = useRef(false);
  const pending = useRef(false);
  onChangeRef.current = onChange;
  const [dictation] = useState(() => (BrowserDictation.isSupported() ? new BrowserDictation() : undefined));
  const [listening, setListening] = useState(false);
  const startListening = () => {
    if (pending.current) return;
    pending.current = true;
    acceptFinal.current = true;
    setListening(true);
    dictation?.pressStart();
  };
  const stopListening = () => {
    setListening(false);
    dictation?.pressEnd();
  };
  useEffect(() => {
    if (!dictation) return;
    const offError = dictation.on('error', () => setListening(false));
    const off = dictation.on('transcript', (transcript: DictationTranscript) => {
      if (transcript.kind !== 'final') return;
      pending.current = false;
      setListening(false);
      const text = transcript.text.trim();
      if (acceptFinal.current && text) onChangeRef.current(text.slice(0, 200));
      acceptFinal.current = false;
    });
    return () => {
      dictation.pressEnd();
      off();
      offError();
    };
  }, [dictation]);
  const changeValue = (next: string) => {
    acceptFinal.current = false;
    stopListening();
    onChange(next);
  };
  return (
    <div className={className}>
      {icon}
      <input
        ref={input}
        aria-label={searchLabel}
        placeholder={placeholder}
        value={value}
        maxLength={200}
        onChange={(event) => changeValue(event.target.value)}
      />
      {clearLabel && value ? (
        <button
          key="clear"
          type="button"
          className={buttonClassName}
          aria-label={clearLabel}
          onClick={() => {
            changeValue('');
            input.current?.focus();
          }}
        >
          <CatalogueIcon name="close" size={18} />
        </button>
      ) : !dictates ? null : (
        <button
          key="dictate"
          type="button"
          className={buttonClassName}
          aria-label={dictateLabel}
          data-listening={listening || undefined}
          disabled={!dictation}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            startListening();
          }}
          onKeyDown={(event) => {
            if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) {
              event.preventDefault();
              startListening();
            }
          }}
          onKeyUp={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              stopListening();
            }
          }}
          onPointerUp={stopListening}
          onPointerCancel={() => {
            acceptFinal.current = false;
            stopListening();
          }}
          onBlur={stopListening}
        >
          <svg
            viewBox="0 0 24 24"
            width="20"
            height="20"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="9" y="3" width="6" height="11" rx="3" />
            <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
          </svg>
        </button>
      )}
      {onClose && (
        <button
          type="button"
          className={buttonClassName}
          aria-label="Close the search"
          onClick={() => {
            changeValue('');
            onClose();
          }}
        >
          <CatalogueIcon name="close" size={18} />
        </button>
      )}
    </div>
  );
}
