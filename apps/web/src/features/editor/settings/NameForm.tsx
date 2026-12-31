import { useState } from 'react';

import { Icon } from '../../../components/Icon';
import { GlassBoardButton, GlassInput } from '../../../components/glass';
import { PanelButton } from './ButtonRow';
import { goAcross, keepInputKeys } from './keys';
import './name-form.css';

/** Asks for the name of what is saved. The space around it does not count. */
export function NameForm({
  label,
  name: first,
  maxLength = 60,
  mayBeEmpty = false,
  disabled,
  onSave,
  onClose,
}: {
  label: string;
  /** What it starts with. */
  name: string;
  maxLength?: number;
  /** An empty name can be saved too: it takes the name off. */
  mayBeEmpty?: boolean;
  disabled: boolean;
  onSave(name: string): void;
  onClose(): void;
}) {
  const [typed, setTyped] = useState(first);
  const name = typed.trim();
  const cannot = disabled || (!name && !mayBeEmpty);
  return (
    <form
      className="naming"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          return onClose();
        }
        keepInputKeys(event);
        /* A caret moves in the name; a controller goes on to the buttons. */
        if (!event.isPropagationStopped()) goAcross(event);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (!cannot) onSave(name);
      }}
    >
      <GlassInput
        aria-label={label}
        autoFocus
        maxLength={maxLength}
        value={typed}
        onChange={({ currentTarget }) => setTyped(currentTarget.value)}
      />
      <PanelButton type="submit" tone="go" disabled={cannot}>
        Save
      </PanelButton>
      <GlassBoardButton className="gb round" aria-label="Cancel" onClick={onClose}>
        <Icon name="close" size={18} />
      </GlassBoardButton>
    </form>
  );
}
