import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BrowserDictation, type DictationTranscript } from '@ogm/voice-client';
import { CatalogueIcon } from './CatalogueIcon';
import './catalogue.css';

export function CatalogueSearch({
  value,
  onChange,
  searchLabel = 'Search the catalogue',
  dictateLabel = 'Dictate',
  clearLabel,
  className = 'catalogue-search',
  buttonClassName = 'catalogue-dictate',
  icon = <CatalogueIcon name="search" size={20} asDrawn />,
}: {
  value: string;
  onChange(value: string): void;
  searchLabel?: string;
  dictateLabel?: string;
  clearLabel?: string;
  className?: string;
  buttonClassName?: string;
  icon?: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const onChangeRef = useRef(onChange);
  const acceptFinal = useRef(false);
  const pending = useRef(false);
  onChangeRef.current = onChange;
  const [dictation] = useState(() => (BrowserDictation.isSupported() ? new BrowserDictation() : undefined));
  useEffect(() => {
    if (!dictation) return;
    const off = dictation.on('transcript', (transcript: DictationTranscript) => {
      if (transcript.kind !== 'final') return;
      pending.current = false;
      const text = transcript.text.trim();
      if (acceptFinal.current && text) onChangeRef.current(text.slice(0, 200));
      acceptFinal.current = false;
    });
    return () => {
      dictation.pressEnd();
      off();
    };
  }, [dictation]);
  const changeValue = (next: string) => {
    acceptFinal.current = false;
    dictation?.pressEnd();
    onChange(next);
  };
  return (
    <div className={className}>
      {icon}
      <input
        ref={input}
        aria-label={searchLabel}
        placeholder="Search"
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
      ) : (
        <button
          key="dictate"
          type="button"
          className={buttonClassName}
          aria-label={dictateLabel}
          disabled={!dictation}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            if (pending.current) return;
            pending.current = true;
            acceptFinal.current = true;
            dictation?.pressStart();
          }}
          onKeyDown={(event) => {
            if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) {
              event.preventDefault();
              if (pending.current) return;
              pending.current = true;
              acceptFinal.current = true;
              dictation?.pressStart();
            }
          }}
          onKeyUp={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              dictation?.pressEnd();
            }
          }}
          onPointerUp={() => dictation?.pressEnd()}
          onPointerCancel={() => {
            acceptFinal.current = false;
            dictation?.pressEnd();
          }}
          onBlur={() => dictation?.pressEnd()}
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
    </div>
  );
}
