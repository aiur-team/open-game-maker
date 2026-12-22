import { useEffect, useState } from 'react';

import { BrowserDictation, type DictationTranscript } from '@ogm/voice-client';

import { Icon } from '../../components/Icon';
import {
  GlassBoardOption,
  GlassButton,
  GlassEditButton,
  GlassOrb,
  GlassPane,
  GlassTextarea,
  LookTile,
} from '../../components/glass';

type Mode = 'face' | 'pick' | 'type';
type OtherDictation = {
  pressStart(): void;
  pressEnd(): void;
  on(event: 'transcript', listener: (transcript: DictationTranscript) => void): () => void;
};

type OtherTileProps = {
  title: string;
  value?: string;
  maxLength?: number;
  full: boolean;
  atLimit?: boolean;
  tall?: boolean;
  look?: boolean;
  disabled?: boolean;
  limitFeedback?: number;
  onChange(value?: string): void;
  onFull?(): void;
  dictation?: OtherDictation;
};

export function OtherTile(props: OtherTileProps) {
  return props.title === 'Genre' ? <GenreOtherTile {...props} /> : <DictatedOtherTile {...props} />;
}

/** The genre's Other choice is typed directly and is saved as the player types. */
function GenreOtherTile({ value, maxLength, full, disabled, onChange, onFull }: OtherTileProps) {
  const [opened, setOpened] = useState(false);
  const [draft, setDraft] = useState(value ?? '');
  if ((opened || value) && !disabled) {
    return (
      <GlassTextarea
        className="new-genre-other"
        aria-label="Your own genre"
        placeholder="Type a genre…"
        rows={2}
        maxLength={maxLength}
        autoFocus={opened}
        value={draft}
        onChange={(event) => {
          const next = event.target.value.slice(0, maxLength);
          // Without this, clearing a genre saved earlier would close the box being typed in.
          setOpened(true);
          setDraft(next);
          onChange(next.trim() || undefined);
        }}
      />
    );
  }
  return (
    <GlassBoardOption
      label="Other"
      icon="ng-other"
      disabled={disabled}
      onClick={() => {
        if (full) onFull?.();
        else setOpened(true);
      }}
    />
  );
}

function DictatedOtherTile({
  title,
  value,
  maxLength,
  full,
  atLimit = false,
  tall = false,
  look = false,
  disabled = false,
  limitFeedback = 0,
  onChange,
  onFull,
  dictation: providedDictation,
}: OtherTileProps) {
  const [mode, setMode] = useState<Mode>('face');
  const [draft, setDraft] = useState(value ?? '');
  const [dictation] = useState<OtherDictation | undefined>(
    () => providedDictation ?? (BrowserDictation.isSupported() ? new BrowserDictation() : undefined),
  );

  useEffect(() => {
    if (!dictation) return;
    const offTranscript = dictation.on('transcript', (transcript: DictationTranscript) => {
      if (transcript.kind !== 'final') return;
      setDraft(transcript.text.slice(0, maxLength));
      setMode('type');
    });
    return () => {
      dictation.pressEnd();
      offTranscript();
    };
  }, [dictation, maxLength]);

  if (value && mode !== 'type') {
    return (
      <GlassPane
        className={`new-option new-other filled${limitFeedback ? ' new-limit-shake' : ''}`}
        tint="info"
        aria-pressed="true"
        data-limit-feedback={limitFeedback ? limitFeedback % 2 : undefined}
      >
        <span className="new-other-text">“{value}”</span>
        <span className="new-other-actions">
          <GlassEditButton
            className="new-mini tap-secondary"
            size="sm"
            onClick={() => {
              setDraft(value);
              setMode('type');
            }}
          />
          <GlassOrb className="new-mini tap-secondary" size="sm" aria-label="Remove" onClick={() => onChange()}>
            <Icon name="close" />
          </GlassOrb>
        </span>
      </GlassPane>
    );
  }

  if (mode === 'type' && !disabled) {
    return (
      <GlassPane className="new-option new-other typing" tint="info">
        <form
          className="new-other-form"
          onSubmit={(event) => {
            event.preventDefault();
            const next = draft.slice(0, maxLength).trim();
            if (next && full && !value) {
              onFull?.();
              return;
            }
            if (next) onChange(next);
            setMode('face');
          }}
        >
          <label className="sr" htmlFor={`new-other-${title}`}>
            Your own {title.toLowerCase()}
          </label>
          <GlassTextarea
            id={`new-other-${title}`}
            rows={3}
            placeholder={maxLength === 0 ? 'No space left for custom choices.' : 'Describe it…'}
            maxLength={maxLength}
            autoFocus
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          <GlassButton tone="go" size="sm" type="submit">
            Add
          </GlassButton>
        </form>
      </GlassPane>
    );
  }

  if (mode === 'pick' && !disabled) {
    return (
      <GlassPane className="new-option new-other picked">
        <GlassButton className="new-other-choice" tone="ghost" aria-label="Type it" onClick={() => setMode('type')}>
          <Icon name="edit" />
          <span>Type</span>
        </GlassButton>
        <GlassButton
          className="new-other-choice"
          tone="ghost"
          aria-label="Say it"
          disabled={!dictation}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture?.(event.pointerId);
            dictation?.pressStart();
          }}
          onPointerUp={() => dictation?.pressEnd()}
          onPointerCancel={() => dictation?.pressEnd()}
        >
          <Icon name="speak" />
          <span>Say it</span>
        </GlassButton>
      </GlassPane>
    );
  }

  const pick = () => {
    if (full) onFull?.();
    else setMode('pick');
  };
  if (look)
    return (
      <LookTile
        aria-label="Other"
        label="Other"
        art={<Icon name="ng-other" />}
        other
        selected={false}
        aria-disabled={atLimit || undefined}
        disabled={disabled}
        onClick={pick}
      />
    );
  return (
    <GlassBoardOption
      label="Other"
      icon="ng-other"
      tall={tall}
      aria-disabled={atLimit || undefined}
      disabled={disabled}
      onClick={pick}
    />
  );
}
