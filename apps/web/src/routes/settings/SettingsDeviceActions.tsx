import { useQuery } from '@tanstack/react-query';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';

import { Icon } from '../../components/Icon';
import { GlassButton, GlassDialog, GlassMenuItem, GlassOrb, GlassRow } from '../../components/glass';
import { OwnedDataImportForm } from '../../features/owned-data/OwnedDataImportForm';
import { rct2OwnedData } from '../../features/owned-data/profiles';
import { createOwnedDataSession } from '../../features/owned-data/session-store';
import { OwnedDataSignOutPendingError, type OwnedDataPackListEntry } from '../../features/owned-data/store';
import { signOut } from '../../lib/api/auth';
import { useSession } from '../../lib/api/session';

type Panel = { kind: 'packs' | 'import' | 'sign-out' } | { kind: 'delete'; packId: string };

function packTitle(packId: string): string {
  return packId === rct2OwnedData.id ? rct2OwnedData.title : packId;
}

function packSummary(pack: OwnedDataPackListEntry) {
  if (pack.status === 'damaged') return { packId: pack.packId, detail: 'Missing or damaged files' };
  const size = pack.files.reduce((total, file) => total + file.size, 0);
  // The Settings query needs the aggregate size and edition, without retaining the local file list.
  const displaySize = new Intl.NumberFormat(undefined, {
    style: 'unit',
    unit: 'megabyte',
    unitDisplay: 'short',
    maximumSignificantDigits: 3,
  }).format(size / 1_000_000);
  return { packId: pack.packId, detail: pack.edition ? `${pack.edition} · ${displaySize}` : displaySize };
}

/** Game files sits on Devices (files kept on this device); Sign out sits on Account. Both share the files dialog. */
export function SettingsDeviceActions({ part }: { part: 'files' | 'sign-out' }) {
  const { data } = useSession();
  const userId = data?.user?.id;
  const sessionId = data?.session?.id;
  return <DeviceActions key={JSON.stringify([userId, sessionId])} part={part} userId={userId} sessionId={sessionId} />;
}

function DeviceActions({
  part,
  userId,
  sessionId,
}: {
  part: 'files' | 'sign-out';
  userId?: string;
  sessionId?: string;
}) {
  const session = useMemo(
    () => (userId && sessionId ? createOwnedDataSession(userId, sessionId) : undefined),
    [userId, sessionId],
  );
  const [panel, setPanel] = useState<Panel>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const panelBody = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    panelBody.current?.querySelector<HTMLElement>('button:not([disabled]), input:not([disabled])')?.focus();
  }, [panel?.kind]);
  const packs = useQuery({
    queryKey: ['owned-data-packs', userId, sessionId],
    enabled: Boolean(session && panel?.kind === 'packs'),
    networkMode: 'always',
    retry: false,
    staleTime: 0,
    gcTime: 0,
    queryFn: async () => (await session!.store.listPacks()).map(packSummary),
  });
  const showPackList = packs.isSuccess && !packs.isFetching;
  const pendingSignOut = packs.error instanceof OwnedDataSignOutPendingError ? packs.error : undefined;

  const show = (next?: Panel) => {
    setError(undefined);
    setPanel(next);
  };
  const showPacks = () => show({ kind: 'packs' });

  const run = async (action: () => Promise<void>, failure: string) => {
    if (busy) return;
    setError(undefined);
    setBusy(true);
    try {
      await action();
    } catch {
      setError(failure);
    } finally {
      setBusy(false);
    }
  };

  const finishSignOut = async () => {
    session?.check();
    await signOut(sessionId);
    window.location.assign('/');
  };

  const requestSignOut = () =>
    run(async () => {
      const hasFiles = await session?.store.hasCachedFiles().catch(() => true);
      session?.check();
      if (hasFiles) show({ kind: 'sign-out' });
      else await finishSignOut();
    }, 'Could not sign out');

  const close = () => {
    if (busy) return;
    if (panel?.kind === 'import' || panel?.kind === 'delete') showPacks();
    else show();
  };

  const title =
    panel?.kind === 'delete'
      ? 'Delete game files'
      : panel?.kind === 'sign-out'
        ? 'Sign out'
        : panel?.kind === 'import'
          ? `Import ${rct2OwnedData.title}`
          : 'Game files';

  return (
    <>
      {session && part === 'files' && (
        <GlassMenuItem className="settings-row" onClick={showPacks} disabled={busy}>
          {/* SettingsHierarchy.dc.html (Devices artboard) draws this folder glyph; copied as drawn. */}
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
            <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
          </svg>
          <span className="settings-grow">Game files</span>
          <svg
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M9 5l7 7-7 7" />
          </svg>
        </GlassMenuItem>
      )}
      {part === 'sign-out' && (
        <GlassMenuItem className="account-sign-out" onClick={() => void requestSignOut()} disabled={busy}>
          {/* Account.dc.html line 41 draws this glyph off the circle-button centring grid; copied as drawn. */}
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
            <path d="M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10" />
          </svg>
          <span className="account-t account-grow">Sign out</span>
        </GlassMenuItem>
      )}
      {!panel && error && <p role="alert">{error}</p>}
      {session && panel && (
        <GlassDialog
          title={title}
          role={panel.kind === 'delete' || panel.kind === 'sign-out' ? 'alertdialog' : 'dialog'}
          backdropClassName="settings-files-backdrop"
          onClose={close}
        >
          <div ref={panelBody}>
            {panel.kind === 'import' ? (
              <OwnedDataImportForm
                declaration={rct2OwnedData}
                session={session}
                busy={busy}
                setBusy={setBusy}
                onImported={showPacks}
                onClose={close}
              />
            ) : (
              <div className="settings-files-body">
                {panel.kind === 'packs' && (
                  <>
                    {packs.isFetching && <p role="status">Checking this device…</p>}
                    {!packs.isFetching && packs.isError && (
                      <p role="alert">{pendingSignOut?.message ?? 'Could not read game files on this device.'}</p>
                    )}
                    {showPackList && packs.data.length === 0 && <p>No game files stored on this device.</p>}
                    {showPackList &&
                      packs.data.map(({ packId, detail }) => (
                        <GlassRow key={packId} className="settings-row">
                          <span className="settings-grow">
                            {packTitle(packId)}
                            <small>{detail}</small>
                          </span>
                          <GlassOrb
                            size="sm"
                            aria-label={`Delete ${packTitle(packId)} files`}
                            onClick={() => show({ kind: 'delete', packId })}
                          >
                            <Icon name="trash" />
                          </GlassOrb>
                        </GlassRow>
                      ))}
                    <div className="settings-files-actions">
                      <GlassButton onClick={close}>Close</GlassButton>
                      <GlassButton
                        tone="go"
                        disabled={Boolean(pendingSignOut)}
                        onClick={() => show({ kind: 'import' })}
                      >
                        Import {rct2OwnedData.title}
                      </GlassButton>
                    </div>
                  </>
                )}
                {panel.kind === 'delete' && (
                  <>
                    <p>Remove the stored {packTitle(panel.packId)} files from this browser?</p>
                    <div className="settings-files-actions">
                      <GlassButton disabled={busy} onClick={close}>
                        Cancel
                      </GlassButton>
                      <GlassButton
                        tone="danger"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            session.check();
                            await session.store.deletePack(panel.packId);
                            showPacks();
                          }, 'Could not delete game files on this device.')
                        }
                      >
                        Delete files
                      </GlassButton>
                    </div>
                  </>
                )}
                {panel.kind === 'sign-out' && (
                  <>
                    <p>Keep or delete any game files stored in this browser for your account.</p>
                    <div className="settings-files-actions">
                      <GlassButton disabled={busy} onClick={close}>
                        Cancel
                      </GlassButton>
                      <GlassButton disabled={busy} onClick={() => void run(finishSignOut, 'Could not sign out')}>
                        Keep files and sign out
                      </GlassButton>
                      <GlassButton
                        tone="danger"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            session.check();
                            await session.store.deleteAll({
                              checkCurrent: session.checkLive,
                              finish: () => signOut(sessionId),
                            });
                            window.location.assign('/');
                          }, 'Could not delete game files and sign out.')
                        }
                      >
                        Delete files and sign out
                      </GlassButton>
                    </div>
                  </>
                )}
                {error && <p role="alert">{error}</p>}
              </div>
            )}
          </div>
        </GlassDialog>
      )}
    </>
  );
}
