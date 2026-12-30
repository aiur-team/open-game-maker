import { useState } from 'react';

import { GlassButton } from '../../../components/glass';
import { archiveVersion } from './api';
import { versionError } from './NewVersionDialog';
import type { VersionBranch } from './rules';
import { VersioningDialog } from './VersioningDialog';

export function ArchiveVersionDialog({
  gameId,
  branch,
  onClose,
}: {
  gameId: string;
  branch: VersionBranch;
  onClose(): void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const archive = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await archiveVersion(gameId, branch.id);
      onClose();
    } catch (reason) {
      setError(versionError(reason, 'Could not archive version'));
      setBusy(false);
    }
  };
  return (
    <VersioningDialog title={`Archive ${branch.name}?`} busy={busy} error={error} onClose={onClose}>
      <p>The version stays in history.</p>
      <div className="versioning-dialog-actions">
        <GlassButton disabled={busy} onClick={onClose}>
          Cancel
        </GlassButton>
        <GlassButton tone="go" size="lg" disabled={busy} onClick={() => void archive()}>
          {busy ? 'Archiving…' : 'Archive version'}
        </GlassButton>
      </div>
    </VersioningDialog>
  );
}
