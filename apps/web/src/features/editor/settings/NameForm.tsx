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
  disabled,
  onSave,
  onClose,
}: {
  label: string;
  /** What it starts with. */
  name: string;
  disabled: boolean;
  onSave(name: string): void;
  onClose(): void;
}) {
  const [typed, setTyped] = useState(first);
  const name = typed.trim();
  return (
    <form
      className="naming"
      onKeyDown={(event) => {
        keepInputKeys(event);
        /* A caret moves in the name; a controller goes on to the buttons. */
        if (!event.isPropagationStopped()) goAcross(event);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled && name) onSave(name);
      }}
    >
      <GlassInput
        aria-label={label}
        autoFocus
        maxLength={60}
        value={typed}
        onChange={({ currentTarget }) => setTyped(currentTarget.value)}
      />
      <PanelButton type="submit" tone="go" disabled={disabled || !name}>
        Save
      </PanelButton>
      <GlassBoardButton className="gb round" aria-label="Cancel" onClick={onClose}>
        <Icon name="close" size={18} />
      </GlassBoardButton>
    </form>
  );
}
