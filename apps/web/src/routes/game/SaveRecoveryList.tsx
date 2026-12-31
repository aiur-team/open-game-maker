import type { ReactNode } from 'react';

import { GlassSaveButton, GlassSaveEntry } from '../../components/glass';
import { saveSlotLoadable } from '../../features/editor/hud/saves';
import { BuildLabel, RevisionLabel, SaveTime, statusLabels } from './save-display';
import type { RecoveryCopy, RecoverySnapshot, SaveRecoverySource } from './save-recovery';

export type ListPage = 'root' | 'history';

function SaveSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="ogm-save-history" aria-label={title}>
      <h3>{title}</h3>
      <div className="ogm-save-history-list ogm-save-recovery-list">{children}</div>
    </section>
  );
}

export function RecoveryDate({ createdAt }: { createdAt: number }) {
  const date = new Date(createdAt);
  if (!Number.isFinite(date.getTime())) return 'Saved game';
  return <SaveTime savedAt={date.toISOString()} now={new Date()} />;
}

export function CopyDetails({ copy, label }: { copy: { saveSchemaVersion?: number }; label: string }) {
  return (
    <>
      {label}
      {copy.saveSchemaVersion === undefined ? '' : ` · v${copy.saveSchemaVersion}`}
    </>
  );
}

function CloudSave({
  revision,
  savedAt,
  buildId,
  releaseVersion,
  thumbnail,
  status,
  synced,
  disabled,
  onRestore,
}: {
  revision: number;
  savedAt?: string;
  buildId?: string;
  releaseVersion?: string;
  thumbnail?: string;
  status: keyof typeof statusLabels;
  synced?: boolean;
  disabled: boolean;
  onRestore(): void;
}) {
  return (
    <GlassSaveEntry
      thumbnail={thumbnail}
      title={savedAt ? <SaveTime savedAt={savedAt} now={new Date()} /> : 'Saved game'}
      detail={
        <>
          {synced ? (
            <>
              Synced
              {(buildId || releaseVersion) && (
                <>
                  {' '}
                  · <BuildLabel buildId={buildId} releaseVersion={releaseVersion} />
                </>
              )}
            </>
          ) : (
            <RevisionLabel buildId={buildId} releaseVersion={releaseVersion} revision={revision} />
          )}
          {statusLabels[status] && <> · {statusLabels[status]}</>}
        </>
      }
      action={
        <GlassSaveButton
          aria-label={`Load cloud revision ${revision}`}
          disabled={disabled || !saveSlotLoadable({ status })}
          onClick={onRestore}
          spatial
          tone="go"
        >
          Load
        </GlassSaveButton>
      }
    />
  );
}

export function RecoveryList({
  data,
  conflict,
  busy,
  loadDisabled,
  onReview,
  onImport,
  onChangeList,
  restore,
}: {
  data: RecoverySnapshot;
  conflict: boolean;
  busy: boolean;
  loadDisabled?: boolean;
  onReview(kind: 'copy' | 'legacy', copy: RecoveryCopy): void;
  onImport(): void;
  onChangeList(page: ListPage): void;
  restore(source: SaveRecoverySource): void;
}) {
  const { cloud, local, legacy } = data;
  const hasConflict = local.some((copy) => copy.conflict);
  const showLocal = local.length > 0 && (conflict || !hasConflict);
  const cloudRow = cloud && (
    <CloudSave
      revision={cloud.headRevision}
      savedAt={cloud.savedAt}
      buildId={cloud.buildId}
      releaseVersion={cloud.releaseVersion}
      thumbnail={cloud.thumbnail}
      status={cloud.status}
      synced={conflict}
      disabled={busy || !!loadDisabled}
      onRestore={() => restore({ kind: 'cloud', revision: cloud.headRevision })}
    />
  );
  return (
    <>
      {cloud || local.length > 0 ? (
        <p className="ogm-save-notice">
          {conflict && cloud && 'Both copies are kept. '}Loading replaces unsaved progress.
        </p>
      ) : (
        <p className="ogm-save-notice">No cloud saves are available.</p>
      )}
      {showLocal && (
        <SaveSection title="This device">
          {local.map((copy, index) => (
            <GlassSaveEntry
              key={copy.key}
              thumbnail={copy.thumbnail}
              title={<RecoveryDate createdAt={copy.createdAt} />}
              detail={<CopyDetails copy={copy} label="Not synced" />}
              action={
                <GlassSaveButton
                  aria-label={local.length > 1 ? `Review copy ${index + 1}` : 'Review'}
                  disabled={busy}
                  onClick={() => onReview('copy', copy)}
                  spatial
                >
                  Review
                </GlassSaveButton>
              }
            />
          ))}
        </SaveSection>
      )}
      {cloudRow && <SaveSection title={conflict ? 'Cloud' : 'Current'}>{cloudRow}</SaveSection>}
      {!conflict && !!cloud?.earlierRevisions?.length && (
        <SaveSection title="Earlier">
          {cloud.earlierRevisions.map((revision) => (
            <CloudSave
              key={revision.revision}
              {...revision}
              disabled={busy || !!loadDisabled}
              onRestore={() => restore({ kind: 'cloud', revision: revision.revision })}
            />
          ))}
        </SaveSection>
      )}
      {legacy.length > 0 && (
        <SaveSection title="Older saves">
          {legacy.map((copy, index) => (
            <GlassSaveEntry
              key={copy.key}
              thumbnail={copy.thumbnail}
              title={<RecoveryDate createdAt={copy.createdAt} />}
              detail={<CopyDetails copy={copy} label="On this device" />}
              action={
                <GlassSaveButton
                  aria-label={legacy.length > 1 ? `Review older save ${index + 1}` : 'Review older save'}
                  disabled={busy}
                  onClick={() => onReview('legacy', copy)}
                  spatial
                >
                  Review
                </GlassSaveButton>
              }
            />
          ))}
        </SaveSection>
      )}
      <div className="ogm-save-content-actions">
        <GlassSaveButton disabled={busy} onClick={onImport} spatial>
          Import copy
        </GlassSaveButton>
        {hasConflict && (
          <GlassSaveButton disabled={busy} onClick={() => onChangeList(conflict ? 'history' : 'root')} spatial>
            {conflict ? 'History' : 'Save copies'}
          </GlassSaveButton>
        )}
      </div>
    </>
  );
}
