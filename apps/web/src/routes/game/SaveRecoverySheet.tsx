import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';

import { GlassInput, GlassRow, GlassSaveButton, GlassSaveEntry, GlassSaveSheet } from '../../components/glass';
import { saveSlotLoadable } from '../../features/editor/hud/saves';
import { CopyDetails, RecoveryDate, RecoveryList, type ListPage } from './SaveRecoveryList';
import type {
  RecoveryCopy,
  RecoverySnapshot,
  ReviewedRecoveryFile,
  SaveRecoveryApi,
  SaveRecoverySource,
} from './save-recovery';

type Page =
  | { kind: ListPage }
  | { kind: 'copy' | 'legacy' | 'discard' | 'attribute'; from: ListPage; copy: RecoveryCopy }
  | { kind: 'export'; from: ListPage; copy: RecoveryCopy; source: 'local' | 'legacy' }
  | { kind: 'choose' | 'cannot-import'; from: ListPage }
  | { kind: 'import'; from: ListPage; file: ReviewedRecoveryFile };

type SaveRecoverySheetProps = {
  recovery: SaveRecoveryApi;
  accountLabel: string;
  gameTitle: string;
  busy?: boolean;
  loadDisabled?: boolean;
  onRestore(source: SaveRecoverySource): Promise<boolean | undefined>;
  onBack(): void;
  onClose(): void;
};

const titles = {
  copy: 'This device',
  legacy: 'Older save',
  discard: 'Discard this copy?',
  attribute: 'Add this copy?',
  export: 'Export copy',
  choose: 'Import copy',
  import: 'Import copy',
  'cannot-import': 'Cannot import',
};

function SaveSummary({
  createdAt,
  detail,
  identity,
}: {
  createdAt: number;
  detail: string;
  identity?: Record<string, string>;
}) {
  return (
    <GlassRow material="card" className="ogm-save-summary">
      <strong className="ogm-save-title">
        <RecoveryDate createdAt={createdAt} />
      </strong>
      <span className="ogm-save-meta">{detail}</span>
      {identity && (
        <dl className="ogm-save-identity">
          {Object.entries(identity).map(([label, value]) => (
            <Fragment key={label}>
              <dt className="ogm-save-notice">{label}</dt>
              <dd>{value}</dd>
            </Fragment>
          ))}
        </dl>
      )}
    </GlassRow>
  );
}

function downloadCopy({ blob, gameTitle }: { blob: Blob; gameTitle: string }) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const name = gameTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  link.href = url;
  link.download = `${name || 'game'}-save.ogmsave`;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}

function ChooseFile({
  disabled,
  onChoose,
  onCancel,
}: {
  disabled: boolean;
  onChoose(file: File): void;
  onCancel(): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <p>Choose a save copy from this device. You can review it before importing.</p>
      <GlassInput
        ref={input}
        aria-label="Save copy file"
        type="file"
        accept=".ogmsave,application/octet-stream"
        hidden
        disabled={disabled}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) onChoose(file);
        }}
      />
      <div className="ogm-save-content-actions">
        <GlassSaveButton disabled={disabled} onClick={onCancel} spatial>
          Cancel
        </GlassSaveButton>
        <GlassSaveButton disabled={disabled} onClick={() => input.current?.click()} spatial tone="go">
          Choose file
        </GlassSaveButton>
      </div>
    </>
  );
}

function CopyReview({
  page,
  busy,
  loadDisabled,
  go,
  restore,
}: {
  page: { kind: 'copy' | 'legacy'; from: ListPage; copy: RecoveryCopy };
  busy: boolean;
  loadDisabled?: boolean;
  go(page: Page): void;
  restore(source: SaveRecoverySource): void;
}) {
  const { copy, from } = page;
  const local = page.kind === 'copy';
  return (
    <>
      <p className="ogm-save-notice">
        {local
          ? 'This copy is on this device and has not synced. Loading replaces unsaved progress.'
          : 'This older copy has no account. You can export it or add it to your account.'}
      </p>
      <div className="ogm-save-history-list ogm-save-recovery-list">
        <GlassSaveEntry
          thumbnail={copy.thumbnail}
          title={<RecoveryDate createdAt={copy.createdAt} />}
          detail={<CopyDetails copy={copy} label="This device" />}
        />
      </div>
      <div className="ogm-save-content-actions">
        {local && (
          <GlassSaveButton
            disabled={busy || loadDisabled || !saveSlotLoadable(copy)}
            onClick={() => restore({ kind: 'local', key: copy.key })}
            spatial
            tone="go"
          >
            Load copy
          </GlassSaveButton>
        )}
        <GlassSaveButton
          disabled={busy}
          onClick={() => go({ kind: 'export', copy, from, source: local ? 'local' : 'legacy' })}
          spatial
        >
          Export copy
        </GlassSaveButton>
        {!local && (
          <GlassSaveButton
            disabled={busy || !saveSlotLoadable(copy)}
            onClick={() => go({ kind: 'attribute', copy, from })}
            spatial
            tone="go"
          >
            Add to account
          </GlassSaveButton>
        )}
      </div>
      {local && (
        <div className="ogm-save-content-actions">
          <GlassSaveButton disabled={busy} onClick={() => go({ kind: 'discard', copy, from })} spatial>
            Discard copy
          </GlassSaveButton>
        </div>
      )}
    </>
  );
}

type ConfirmPage = Extract<Page, { from: ListPage }>;

function RecoveryConfirmation({
  page,
  back,
  busy,
  accountLabel,
  gameTitle,
  confirm,
}: {
  page: ConfirmPage;
  back(): void;
  busy: boolean;
  accountLabel: string;
  gameTitle: string;
  confirm(): void;
}) {
  let title: string;
  let summary: ReactNode;
  let message: string;
  let cancel = 'Cancel';
  let tone: 'go' | 'danger' = 'go';
  switch (page.kind) {
    case 'export':
      title = 'Download copy';
      summary = (
        <SaveSummary
          createdAt={page.copy.createdAt}
          detail={`${page.source === 'legacy' ? 'Older copy' : 'This device'} · ${gameTitle}`}
        />
      );
      message = 'Save a file to keep a copy of this progress. It may contain private game data.';
      break;
    case 'discard':
      title = 'Discard copy';
      summary = <SaveSummary createdAt={page.copy.createdAt} detail="This device · Not synced" />;
      message = 'This copy will be removed from this device and cannot be undone. Your cloud save stays.';
      cancel = 'Keep copy';
      tone = 'danger';
      break;
    case 'attribute':
      title = 'Add to this account';
      summary = (
        <SaveSummary
          createdAt={page.copy.createdAt}
          detail={`Older copy · ${gameTitle}`}
          identity={{ 'Signed in as': accountLabel }}
        />
      );
      message = 'We cannot tell who made this copy. Only add it if it belongs to you.';
      break;
    case 'import':
      title = 'Import copy';
      summary = (
        <SaveSummary
          createdAt={page.file.createdAt}
          detail={`Save copy · v${page.file.saveSchemaVersion}`}
          identity={{ Game: gameTitle, 'Import to': accountLabel }}
        />
      );
      message = 'Only import it if it belongs to you. Your existing saves stay in place.';
      break;
    default:
      return null;
  }

  return (
    <>
      {summary}
      {page.kind === 'import' && <p className="ogm-save-notice">Matches this game; ownership cannot be verified.</p>}
      <p>{message}</p>
      <div className="ogm-save-content-actions">
        <GlassSaveButton disabled={busy} onClick={back} spatial tone={page.kind === 'discard' ? 'go' : 'glass'}>
          {cancel}
        </GlassSaveButton>
        <GlassSaveButton disabled={busy} onClick={confirm} spatial tone={tone}>
          {title}
        </GlassSaveButton>
      </div>
    </>
  );
}

function backPage(page: Page): Page | undefined {
  if (!('from' in page)) return page.kind === 'history' ? { kind: 'root' } : undefined;
  switch (page.kind) {
    case 'export':
      return { kind: page.source === 'legacy' ? 'legacy' : 'copy', copy: page.copy, from: page.from };
    case 'discard':
      return { kind: 'copy', copy: page.copy, from: page.from };
    case 'attribute':
      return { kind: 'legacy', copy: page.copy, from: page.from };
    case 'import':
    case 'cannot-import':
      return { kind: 'choose', from: page.from };
    default:
      return { kind: page.from };
  }
}

function useRecovery(recovery: SaveRecoveryApi) {
  const [loaded, setLoaded] = useState<{ owner: SaveRecoveryApi; snapshot: RecoverySnapshot }>();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const operation = useRef<symbol>(undefined);
  const activeRecovery = useRef(recovery);
  activeRecovery.current = recovery;

  useEffect(() => {
    let active = true;
    setWorking(false);
    setError('');
    void recovery.snapshot().then(
      (snapshot) => {
        if (active) setLoaded({ owner: recovery, snapshot });
      },
      () => {
        if (active) setError('Saves unavailable');
      },
    );
    return () => {
      active = false;
      operation.current = undefined;
    };
  }, [recovery]);

  const run = async (work: (active: () => boolean) => Promise<void>, errorMessage: string) => {
    if (operation.current) return;
    const key = Symbol();
    operation.current = key;
    const active = () => operation.current === key && activeRecovery.current === recovery;
    setWorking(true);
    setError('');
    try {
      await work(active);
    } catch {
      if (active()) setError(errorMessage);
    } finally {
      if (active()) {
        operation.current = undefined;
        setWorking(false);
      }
    }
  };

  const reload = async (active: () => boolean) => {
    if (!active()) return;
    setLoaded(undefined);
    try {
      const snapshot = await recovery.snapshot();
      if (active()) setLoaded({ owner: recovery, snapshot });
    } catch {
      if (active()) setError('Saves unavailable');
    }
  };
  const data = loaded?.owner === recovery ? loaded.snapshot : undefined;
  return { data, working, error, setError, run, reload };
}

export function SaveRecoverySheet({
  recovery,
  accountLabel,
  gameTitle,
  busy,
  loadDisabled,
  onRestore,
  onBack,
  onClose,
}: SaveRecoverySheetProps) {
  const [selection, setSelection] = useState<{ owner: SaveRecoveryApi; page: Page }>();
  const page: Page = selection?.owner === recovery ? selection.page : { kind: 'root' };
  const { data, working, error, setError, run, reload } = useRecovery(recovery);
  const blocked = !!busy || working;
  const conflict = page.kind === 'root' && !!data?.local.some((copy) => copy.conflict);
  const go = (next: Page) => {
    setError('');
    setSelection({ owner: recovery, page: next });
  };
  const back = () => {
    if (blocked) return;
    const previous = backPage(page);
    if (previous) go(previous);
    else onBack();
  };
  const restore = (source: SaveRecoverySource) => {
    if (!blocked && !loadDisabled)
      void run(async () => {
        await onRestore(source);
      }, 'Load failed');
  };
  const choose = (file: File, from: ListPage) => {
    void run(async (active) => {
      try {
        const reviewed = await recovery.inspectFile(file);
        if (active()) go({ kind: 'import', from, file: reviewed });
      } catch {
        if (active()) go({ kind: 'cannot-import', from });
      }
    }, 'Cannot import this copy');
  };
  const confirm = () => {
    if (!('from' in page)) return;
    void run(async (active) => {
      switch (page.kind) {
        case 'export': {
          const blob = await recovery.exportCopy(page.source, page.copy.key);
          if (active()) {
            downloadCopy({ blob, gameTitle });
            go({ kind: page.source === 'local' ? 'copy' : 'legacy', from: page.from, copy: page.copy });
          }
          return;
        }
        case 'discard':
          await recovery.discard(page.copy.key);
          break;
        case 'attribute':
          await recovery.attributeLegacy(page.copy.key);
          break;
        case 'import':
          await recovery.importCopy(page.file);
          break;
        default:
          return;
      }
      if (active()) go({ kind: 'root' });
      await reload(active);
    }, 'The save copy could not be updated');
  };
  const title =
    page.kind === 'root' || page.kind === 'history' ? (conflict ? 'Save conflict' : 'History') : titles[page.kind];

  return (
    <GlassSaveSheet
      key={page.kind}
      title={title}
      className="platform-pause-dialog"
      backdropClassName="platform-pause-shade"
      onBack={back}
      onClose={() => {
        if (!blocked) onClose();
      }}
      busy={blocked}
      contentSized
    >
      {error && <p role="alert">{error}</p>}
      {(page.kind === 'root' || page.kind === 'history') &&
        (data ? (
          <RecoveryList
            data={data}
            conflict={conflict}
            busy={blocked}
            loadDisabled={loadDisabled}
            onReview={(kind, copy) => go({ kind, copy, from: page.kind })}
            onImport={() => go({ kind: 'choose', from: page.kind })}
            onChangeList={(kind) => go({ kind })}
            restore={restore}
          />
        ) : (
          !error && <p role="status">Checking saves…</p>
        ))}
      {(page.kind === 'copy' || page.kind === 'legacy') && (
        <CopyReview
          page={{ kind: page.kind, copy: page.copy, from: page.from }}
          busy={blocked}
          loadDisabled={loadDisabled}
          go={go}
          restore={restore}
        />
      )}
      {page.kind === 'choose' && (
        <ChooseFile disabled={blocked} onChoose={(file) => choose(file, page.from)} onCancel={back} />
      )}
      {page.kind === 'cannot-import' && (
        <>
          <p role="alert">This copy could not be verified for this game. Nothing was imported.</p>
          <div className="ogm-save-content-actions">
            <GlassSaveButton onClick={() => go({ kind: page.from })} spatial>
              Keep existing saves
            </GlassSaveButton>
            <GlassSaveButton onClick={back} spatial tone="go">
              Choose another file
            </GlassSaveButton>
          </div>
        </>
      )}
      {'from' in page && (
        <RecoveryConfirmation
          page={page}
          back={back}
          busy={blocked}
          accountLabel={accountLabel}
          gameTitle={gameTitle}
          confirm={confirm}
        />
      )}
    </GlassSaveSheet>
  );
}
