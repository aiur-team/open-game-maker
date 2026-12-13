import { useId, useState, type FormEvent } from 'react';
import type { OwnedDataDeclaration } from '@ogm/contracts/game';

import { GlassButton, GlassField, GlassInput, GlassSegmented } from '../../components/glass';
import { OwnedDataSessionChangedError, type createOwnedDataSession } from './session-store';
import { OwnedDataSignOutPendingError } from './store';
import { OwnedDataSelectionError, validateOwnedData } from './validate';
import { importOwnedDataZip, OwnedDataZipError } from './zip';

const inputLabels = { zip: 'ZIP archive', folder: 'Game folder', files: 'Game files' };

export function OwnedDataImportForm({
  declaration,
  session,
  busy,
  setBusy,
  onImported,
  onClose,
}: {
  declaration: OwnedDataDeclaration;
  session: ReturnType<typeof createOwnedDataSession>;
  busy: boolean;
  setBusy(busy: boolean): void;
  onImported(): void;
  onClose(): void;
}) {
  const inputId = useId();
  const [kind, setKind] = useState(declaration.accepts[0]!);
  const [selection, setSelection] = useState<File[]>([]);
  const [error, setError] = useState<string>();
  const canImport = selection.length > 0 && !busy;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canImport) return;
    setError(undefined);
    setBusy(true);
    try {
      session.check();
      if (kind === 'zip') {
        await importOwnedDataZip(selection[0]!, declaration, session.store, session.check);
      } else {
        const validated = await validateOwnedData(
          selection.map((blob) => ({ path: kind === 'folder' ? blob.webkitRelativePath : blob.name, blob })),
          declaration,
        );
        session.check();
        await session.store.importPack({
          packId: declaration.id,
          requiredPaths: declaration.detect.map(({ path }) => path),
          provenance: 'player-confirmed',
          ...validated,
        });
      }
      session.check();
      onImported();
    } catch (error) {
      let issue = error;
      try {
        session.check();
      } catch (sessionError) {
        issue = sessionError;
      }
      setError(
        issue instanceof OwnedDataSelectionError ||
          issue instanceof OwnedDataZipError ||
          issue instanceof OwnedDataSessionChangedError ||
          issue instanceof OwnedDataSignOutPendingError
          ? issue.message
          : 'Could not store the game files on this device. Check the available storage and try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="settings-files-body" onSubmit={(event) => void submit(event)}>
      <p>Choose files from a copy you own. Files stay in this browser. Play is currently unavailable.</p>
      <GlassSegmented
        label="File type"
        value={kind}
        options={declaration.accepts.map((value) => ({
          value,
          label: value === 'folder' ? 'Folder' : value === 'zip' ? 'ZIP' : 'Files',
        }))}
        disabled={busy}
        onValueChange={(value) => {
          if (value === kind) return;
          const accepted = declaration.accepts.find((item) => item === value);
          if (!accepted) return;
          setKind(accepted);
          setSelection([]);
          setError(undefined);
        }}
      />
      <GlassField id={inputId} label={inputLabels[kind]}>
        <GlassInput
          key={kind}
          id={inputId}
          type="file"
          {...(kind === 'folder' ? { webkitdirectory: '' } : {})}
          accept={kind === 'zip' ? '.zip,application/zip' : undefined}
          multiple={kind !== 'zip'}
          disabled={busy}
          onChange={(event) => {
            setSelection(Array.from(event.currentTarget.files ?? []));
            setError(undefined);
          }}
        />
      </GlassField>
      {error && <p role="alert">{error}</p>}
      <div className="settings-files-actions">
        <GlassButton disabled={busy} onClick={onClose}>
          Cancel
        </GlassButton>
        <GlassButton type="submit" tone="go" disabled={!canImport}>
          {busy ? 'Importing…' : 'Import files'}
        </GlassButton>
      </div>
    </form>
  );
}
