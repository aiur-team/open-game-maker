import { useEffect, useId, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import type { PairJson } from '@ogm/contracts/devices';

import { Icon } from '../../components/Icon';
import {
  GlassButton,
  GlassDialog,
  GlassDropZone,
  GlassEmptyState,
  GlassInput,
  GlassList,
  GlassOrb,
  GlassRow,
  GlassSwitch,
} from '../../components/glass';
import { ApiError } from '../../lib/api/client';
import {
  downloadPairFile,
  linkDevice,
  mapDeviceProfile,
  postDeviceImport,
  type DeviceImport,
  type ImportProfile,
  type KnownDeviceImport,
  type UnlinkedImportDevice,
} from '../../lib/api/devices';
import { CardImportError, collectDroppedFiles, readCardImport, type CardFile, type CardImport } from './card-files';
import './import-sheet.css';

type Selection = { card: CardImport; preview: DeviceImport };

export async function importFromCard(files: readonly (File | CardFile)[], signal?: AbortSignal): Promise<Selection> {
  const card = await readCardImport(files);
  signal?.throwIfAborted();
  return { card, preview: await postDeviceImport(card.body, true, signal) };
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof CardImportError) return error.message;
  if (error instanceof ApiError) {
    const code = error.body && typeof error.body === 'object' && 'error' in error.body ? error.body.error : null;
    if (code === 'device_paired_elsewhere') return 'This device belongs to another OGM account.';
    if (code === 'device_key_mismatch') return 'This card does not match the linked device.';
    if (error.status === 413) return 'This card has more than 8 MB of game data. Import it in parts.';
  }
  return fallback;
}

function DeviceRow({ name, linked }: { name: string; linked: boolean }) {
  return (
    <GlassList>
      <GlassRow>
        <span className="import-device-icon" aria-hidden="true">
          <svg
            viewBox="0 0 48 48"
            width="26"
            height="26"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
          >
            <rect x="11" y="4" width="26" height="19" rx="3" />
            <rect x="11" y="25" width="26" height="19" rx="3" />
            <path d="M17 31v6m-3-3h6" />
          </svg>
        </span>
        <div className="import-device">
          <div className="import-row-title">{name}</div>
          <div className="import-row-detail">{linked ? 'Linked' : 'Not linked'}</div>
        </div>
      </GlassRow>
    </GlassList>
  );
}

function ImportCounts({
  data,
  editable,
  pending,
  onMap,
}: {
  data: KnownDeviceImport;
  editable: boolean;
  pending: boolean;
  onMap(profile: ImportProfile, checked: boolean): void;
}) {
  const [playersOpen, setPlayersOpen] = useState(false);
  const playersId = useId();
  const { summary, profiles } = data;
  const canMap = editable && profiles.length > 0;
  return (
    <>
      <GlassList>
        <GlassRow>
          <span className="import-row-title">Scores</span>
          <span className="import-count">{(summary.newScores + summary.flagged).toLocaleString()}</span>
        </GlassRow>
        <GlassRow>
          <span className="import-row-title">Saves</span>
          <span className="import-count">{(summary.savesApplied + summary.saveConflicts).toLocaleString()}</span>
        </GlassRow>
        {summary.unsupported > 0 && (
          <GlassRow>
            <span className="import-row-title">Newer-format records</span>
            <span className="import-count">{summary.unsupported.toLocaleString()}</span>
          </GlassRow>
        )}
        {canMap ? (
          <GlassButton
            tone="ghost"
            embedded
            block
            aria-expanded={playersOpen}
            aria-controls={playersId}
            onClick={() => setPlayersOpen(!playersOpen)}
          >
            <span className="import-row-title">Players</span>
            <span className="import-count">{profiles.length.toLocaleString()}</span>
          </GlassButton>
        ) : (
          <GlassRow>
            <span className="import-row-title">Players</span>
            <span className="import-count">{profiles.length.toLocaleString()}</span>
          </GlassRow>
        )}
      </GlassList>
      {summary.unsupported > 0 && (
        <p>
          {editable
            ? 'Import to keep records that use a newer format.'
            : 'Newer-format records saved for a future update.'}
        </p>
      )}
      {canMap && (
        <GlassList id={playersId} hidden={!playersOpen}>
          {profiles.map((profile) => (
            <GlassRow key={profile.profileId}>
              <span className="import-row-title">{profile.name}</span>
              <span className="import-row-detail">This is me</span>
              <GlassSwitch
                aria-label={`This is me: ${profile.name}`}
                checked={profile.mappedToMe}
                aria-disabled={pending}
                onCheckedChange={(checked) => onMap(profile, checked)}
              />
            </GlassRow>
          ))}
        </GlassList>
      )}
      {!editable && summary.newBests.length > 0 && (
        <GlassList aria-label="New personal bests">
          {summary.newBests.map(({ game, board, player, value }, i) => (
            <GlassRow key={i}>
              <div className="import-device">
                <div className="import-row-title">{game}</div>
                <div className="import-row-detail">
                  {player} · {board}
                </div>
              </div>
              <span className="import-count">{value.toLocaleString()}</span>
            </GlassRow>
          ))}
        </GlassList>
      )}
      {summary.saveConflicts > 0 && (
        <p>
          {summary.saveConflicts === 1
            ? '1 save kept as a copy'
            : `${summary.saveConflicts.toLocaleString()} saves kept as copies`}
          {editable ? '.' : '. Open the game’s Saves to choose.'}
        </p>
      )}
    </>
  );
}

export function ImportSheet({ userId, onClose, onLinked }: { userId: string; onClose(): void; onLinked(): void }) {
  const [selection, setSelection] = useState<Selection>();
  const [result, setResult] = useState<KnownDeviceImport>();
  const [pairJson, setPairJson] = useState<PairJson>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState<string>();
  const [previewStale, setPreviewStale] = useState(false);
  const inFlight = useRef<AbortController>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const preview = selection?.preview;
  const unknownDevice = preview?.device.known === false ? preview.device : undefined;
  const knownPreview = preview && 'summary' in preview ? preview : undefined;
  const summary = knownPreview?.summary;
  const noImportableRecords =
    summary &&
    summary.newScores + summary.savesApplied + summary.saveConflicts + summary.flagged + summary.unsupported === 0;
  const rejected =
    (selection?.card.rejectedRecords ?? 0) +
    ((result ?? knownPreview)?.results.filter(({ status }) => status === 'rejected').length ?? 0);
  const rejectedMessage =
    rejected === 1 ? '1 record couldn’t be imported.' : `${rejected.toLocaleString()} records couldn’t be imported.`;
  const view = result
    ? 'result'
    : noImportableRecords
      ? 'nothing'
      : knownPreview
        ? 'preview'
        : unknownDevice
          ? 'unknown'
          : 'drop';
  const unlinkedName = selection?.card.name ?? 'Miyoo Mini Flip';

  useEffect(() => () => inFlight.current?.abort(), []);
  useEffect(() => {
    back.current?.focus();
  }, [view]);

  async function run(label: string, fallback: string, action: (signal: AbortSignal) => Promise<void>) {
    if (inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setError(undefined);
    setPending(label);
    try {
      await action(controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorMessage(cause, fallback));
    } finally {
      inFlight.current = null;
      if (!controller.signal.aborted) setPending(undefined);
    }
  }

  function selectFiles(files: Promise<readonly (File | CardFile)[]> | File[]) {
    return run('Checking card…', 'Could not check this card. Try again.', async (signal) => {
      const selected = await importFromCard(await files, signal);
      signal.throwIfAborted();
      setSelection(selected);
    });
  }

  function pick(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (files.length > 0) void selectFiles(files);
  }

  function drop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    if (!inFlight.current) void selectFiles(collectDroppedFiles(event.dataTransfer));
  }

  function showPreview(card: CardImport, preview: DeviceImport) {
    if (!preview.device.known) setPairJson(undefined);
    setSelection({ card, preview });
    setPreviewStale(false);
  }

  async function refreshPreview(card: CardImport, signal: AbortSignal) {
    const next = await postDeviceImport(card.body, true, signal);
    signal.throwIfAborted();
    showPreview(card, next);
  }

  async function link(device: UnlinkedImportDevice) {
    if (!selection) return;
    await run(
      pairJson ? 'Checking card…' : 'Linking device…',
      'Could not finish linking the card. Try again.',
      async (signal) => {
        if (!pairJson) {
          const linked = await linkDevice(device, unlinkedName);
          onLinked();
          signal.throwIfAborted();
          setPairJson(linked.pairJson);
        }
        await refreshPreview(selection.card, signal);
      },
    );
  }

  async function importRecords() {
    if (!selection) return;
    if (previewStale) {
      await run('Checking card…', 'Could not check this card. Try again.', (signal) =>
        refreshPreview(selection.card, signal),
      );
      return;
    }
    await run('Importing…', 'Could not import this card. Try again.', async (signal) => {
      const imported = await postDeviceImport(selection.card.body, false, signal);
      signal.throwIfAborted();
      if ('summary' in imported) setResult(imported);
      else showPreview(selection.card, imported);
    });
  }

  async function mapProfile(profile: ImportProfile, checked: boolean) {
    if (!selection || !knownPreview) return;
    await run('Updating player…', 'Could not update the preview. Try again.', async (signal) => {
      setPreviewStale(true);
      await mapDeviceProfile(knownPreview.device.deviceId, profile, checked ? userId : null, signal);
      await refreshPreview(selection.card, signal);
    });
  }

  return (
    <GlassDialog className="import-sheet" title="Import from a card" onClose={onClose}>
      <GlassOrb className="import-back" size="sm" ref={back} aria-label="Back" onClick={onClose}>
        <Icon name="caretLeft" />
      </GlassOrb>
      <div className="import-body">
        {view === 'drop' && (
          <GlassDropZone className="import-drop-zone" onDragOver={(event) => event.preventDefault()} onDrop={drop}>
            <svg
              viewBox="0 0 48 48"
              width="64"
              height="64"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M6 12a3 3 0 0 1 3-3h10l4 5h16a3 3 0 0 1 3 3v19a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3z" />
              <path d="M24 34V21m-5.5 5.5L24 21l5.5 5.5" strokeLinecap="round" />
            </svg>
            <span>Drop the OGM folder</span>
          </GlassDropZone>
        )}
        {view === 'drop' && (
          <>
            <GlassInput
              ref={folderInput}
              type="file"
              {...{ webkitdirectory: '' }}
              aria-label="Choose OGM folder"
              hidden
              onChange={pick}
            />
            <GlassInput
              ref={fileInput}
              type="file"
              accept=".ogmsync"
              aria-label="Choose .ogmsync file"
              hidden
              onChange={pick}
            />
          </>
        )}
        {view === 'unknown' && <DeviceRow name={unlinkedName} linked={Boolean(pairJson)} />}
        {view === 'preview' && knownPreview && <DeviceRow name={knownPreview.device.name} linked />}
        {view === 'preview' && knownPreview && (
          <ImportCounts data={knownPreview} editable pending={Boolean(pending) || previewStale} onMap={mapProfile} />
        )}
        {view === 'nothing' && (
          <GlassEmptyState
            tone={rejected ? 'glass' : 'done'}
            message={rejected ? rejectedMessage : 'Nothing new'}
            icon={rejected ? undefined : <Icon name="check" />}
            role="status"
          />
        )}
        {result && (
          <>
            <GlassEmptyState tone="done" message="Import complete" icon={<Icon name="check" />} role="status" />
            <ImportCounts data={result} editable={false} pending={false} onMap={mapProfile} />
          </>
        )}
        {pairJson && (
          <div className="import-pair">
            <GlassButton size="sm" onClick={() => downloadPairFile(pairJson)}>
              Download pair.json
            </GlassButton>
            <p>Copy it into the OGM folder on the card to enable Wi-Fi sync.</p>
          </div>
        )}
        {rejected > 0 && view !== 'nothing' && <p>{rejectedMessage}</p>}
        {pending && <p role="status">{pending}</p>}
        {error && <p role="alert">{error}</p>}
      </div>
      <div className="import-actions">
        {view === 'drop' && (
          <>
            <GlassButton
              className="import-file-choice"
              size="sm"
              tone="ghost"
              aria-disabled={Boolean(pending)}
              onClick={() => fileInput.current?.click()}
            >
              Choose file
            </GlassButton>
            <GlassButton block aria-disabled={Boolean(pending)} onClick={() => folderInput.current?.click()}>
              Choose folder
            </GlassButton>
          </>
        )}
        {view === 'unknown' && unknownDevice && (
          <GlassButton
            block
            tone="go"
            size="lg"
            aria-disabled={Boolean(pending)}
            onClick={() => void link(unknownDevice)}
          >
            {pairJson ? 'Check card' : 'Link to me'}
          </GlassButton>
        )}
        {view === 'preview' && (
          <GlassButton block tone="go" size="lg" aria-disabled={Boolean(pending)} onClick={() => void importRecords()}>
            {previewStale ? 'Check card' : 'Import'}
          </GlassButton>
        )}
        {(view === 'nothing' || view === 'result') && (
          <GlassButton block tone="go" size="lg" onClick={onClose}>
            Done
          </GlassButton>
        )}
      </div>
    </GlassDialog>
  );
}
