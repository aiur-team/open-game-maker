import { useId, useState, type FormEvent } from 'react';

import { GlassButton, GlassField, GlassInput } from '../../../components/glass';
import { ApiError } from '../../../lib/api/client';
import { createVersion } from './api';
import { VersioningDialog } from './VersioningDialog';

export function NewVersionDialog({
  gameId,
  fromBranchId,
  suggestedNumber,
  onCreated,
  onClose,
}: {
  gameId: string;
  fromBranchId: string;
  suggestedNumber: number;
  onCreated(branchId: string): void;
  onClose(): void;
}) {
  const [name, setName] = useState(`Version ${suggestedNumber}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const nameId = useId();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const nextName = name.trim();
    if (nextName === '') return;
    setBusy(true);
    setError(undefined);
    try {
      const created = await createVersion(gameId, { name: nextName, fromBranchId });
      onCreated(created.id);
    } catch (reason) {
      setError(versionError(reason, 'Could not create version'));
      setBusy(false);
    }
  };

  return (
    <VersioningDialog title="New version" busy={busy} error={error} onClose={onClose}>
      <form className="versioning-dialog-form" onSubmit={(event) => void submit(event)}>
        <GlassField id={nameId} label="Name">
          <GlassInput
            id={nameId}
            value={name}
            maxLength={80}
            onChange={(event) => setName(event.currentTarget.value)}
          />
        </GlassField>
        <div className="versioning-dialog-actions">
          <GlassButton disabled={busy} onClick={onClose}>
            Cancel
          </GlassButton>
          <GlassButton tone="go" size="lg" type="submit" disabled={busy || name.trim() === ''}>
            {busy ? 'Creating…' : 'Create version'}
          </GlassButton>
        </div>
      </form>
    </VersioningDialog>
  );
}

export function versionError(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (typeof error.body === 'string' && error.body !== '') return error.body;
    if (error.body !== undefined) return JSON.stringify(error.body);
  }
  return error instanceof Error ? error.message : fallback;
}
