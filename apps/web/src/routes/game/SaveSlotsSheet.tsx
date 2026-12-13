import type { SaveSlot } from '@ogm/contracts/browser';

import { GlassSaveHistory, GlassSaveSheet, GlassSaveSlot } from '../../components/glass';
import { saveSlotLabel, saveSlotLoadable, saveSlotOptions, type SaveSlotId } from '../../features/editor/hud/saves';

const statusLabels = {
  ok: undefined,
  needs_migration: 'Updates on load',
  unsupported_old: 'Too old',
  incompatible_after_rollback: 'Newer version',
} satisfies Record<SaveSlot['status'], string | undefined>;

const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short' });
const monthDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const yearMonthDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

function SaveTime({ savedAt, now }: { savedAt: string; now: Date }) {
  const date = new Date(savedAt);
  if (Number.isNaN(date.getTime())) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const lastWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
  let text: string;
  if (date >= today && date < tomorrow) text = `Today, ${clock.format(date)}`;
  else if (date >= yesterday && date < today) text = `Yesterday, ${clock.format(date)}`;
  else if (date >= lastWeek && date < today) text = `${weekday.format(date)}, ${clock.format(date)}`;
  else text = (date.getFullYear() === now.getFullYear() ? monthDay : yearMonthDay).format(date);
  return (
    <time dateTime={savedAt} title={date.toLocaleString()}>
      {text}
    </time>
  );
}

function BuildLabel({ buildId, releaseVersion }: { buildId?: string; releaseVersion?: string }) {
  if (releaseVersion) {
    const version = releaseVersion.replace(/^v/u, '');
    const short = /^(\d+)\.0\.0$/u.exec(version)?.[1] ?? version;
    return <span title={`v${version}`}>v{short}</span>;
  }
  if (!buildId) return null;
  if (buildId.length <= 12) return buildId;
  return (
    <span title={buildId}>
      <span aria-hidden="true">…{buildId.slice(-8)}</span>
      <span className="sr">Build {buildId}</span>
    </span>
  );
}

function RevisionLabel({
  buildId,
  releaseVersion,
  revision,
}: {
  buildId?: string;
  releaseVersion?: string;
  revision: number;
}) {
  return (
    <>
      {(buildId || releaseVersion) && (
        <>
          <BuildLabel buildId={buildId} releaseVersion={releaseVersion} /> ·{' '}
        </>
      )}
      revision {revision}
    </>
  );
}

export function SaveSlotsSheet({
  slots,
  detailSlot,
  historyThumbnails,
  busy,
  loadDisabled,
  saveDisabled,
  manualAutoSave,
  onOpenSlot,
  onLoad,
  onSave,
  onBack,
  onClose,
  onEscape,
}: {
  slots: readonly SaveSlot[];
  detailSlot?: SaveSlotId;
  historyThumbnails?: ReadonlyMap<number, string>;
  busy?: boolean;
  loadDisabled?: boolean;
  saveDisabled?: boolean;
  manualAutoSave: boolean;
  onOpenSlot(id: SaveSlotId): void;
  onLoad(id: SaveSlotId, revision: number): void;
  onSave(id: SaveSlotId): void;
  onBack(): void;
  onClose(): void;
  onEscape?(): void;
}) {
  const now = new Date();
  const selected = slots.find((slot) => slot.slotId === detailSlot);
  const cannotWrite = (id: SaveSlotId) => busy || saveDisabled || (id === 'auto' && !manualAutoSave);

  function loadAction(id: SaveSlotId, slot: SaveSlot | undefined) {
    if (!slot) return undefined;
    return {
      label: `Load ${saveSlotLabel(id)}`,
      disabled: busy || loadDisabled || !saveSlotLoadable(slot),
      run: () => onLoad(id, slot.headRevision),
    };
  }

  return (
    <GlassSaveSheet
      title={detailSlot === undefined ? 'Saves' : 'History'}
      className="platform-pause-dialog"
      backdropClassName="platform-pause-shade"
      onBack={detailSlot === undefined ? undefined : onBack}
      onClose={onClose}
      onEscape={detailSlot === undefined ? onEscape : onBack}
      busy={busy}
    >
      {loadDisabled && <p className="ogm-save-notice">Update game to load</p>}
      {detailSlot === undefined ? (
        <div role="group" aria-label="Save slots" data-part="slots">
          {saveSlotOptions(slots).map(({ id, slot }) => {
            const name = saveSlotLabel(id);
            const state = !slot ? 'empty' : saveSlotLoadable(slot) ? undefined : 'unavailable';
            return (
              <GlassSaveSlot
                key={id}
                data-part={`slot-${id}`}
                thumbnail={slot?.thumbnail}
                title={slot?.savedAt ? <SaveTime savedAt={slot.savedAt} now={now} /> : slot ? 'Saved game' : 'Empty'}
                detail={
                  slot ? (
                    <>
                      {id === 'auto' && 'Auto save'}
                      {id === 'auto' && (slot.buildId || slot.releaseVersion) && ' · '}
                      <BuildLabel buildId={slot.buildId} releaseVersion={slot.releaseVersion} />
                    </>
                  ) : undefined
                }
                state={state}
                status={slot ? statusLabels[slot.status] : undefined}
                open={{ label: `Open ${name}`, disabled: busy, run: () => onOpenSlot(id) }}
                save={{ label: `Save to ${name}`, disabled: cannotWrite(id), run: () => onSave(id) }}
                load={loadAction(id, slot)}
                spatial
              />
            );
          })}
        </div>
      ) : (
        <>
          <GlassSaveSlot
            data-part="current"
            thumbnail={selected?.thumbnail}
            title={
              selected?.savedAt ? <SaveTime savedAt={selected.savedAt} now={now} /> : selected ? 'Saved game' : 'Empty'
            }
            detail={
              selected ? (
                <RevisionLabel
                  buildId={selected.buildId}
                  releaseVersion={selected.releaseVersion}
                  revision={selected.headRevision}
                />
              ) : undefined
            }
            status={selected ? statusLabels[selected.status] : undefined}
            state={!selected ? 'empty' : saveSlotLoadable(selected) ? undefined : 'unavailable'}
            save={{ label: 'Save here', disabled: cannotWrite(detailSlot), run: () => onSave(detailSlot) }}
            load={loadAction(detailSlot, selected)}
            expanded
            spatial
          />
          <GlassSaveHistory
            entries={(selected?.earlierRevisions ?? [])
              .filter(saveSlotLoadable)
              .map(({ revision, buildId, releaseVersion, savedAt, thumbnail }) => ({
                id: revision,
                title: <SaveTime savedAt={savedAt} now={now} />,
                detail: <RevisionLabel buildId={buildId} releaseVersion={releaseVersion} revision={revision} />,
                thumbnail: historyThumbnails?.get(revision) ?? thumbnail,
                load: {
                  label: `Load revision ${revision}`,
                  disabled: busy || loadDisabled,
                  run: () => onLoad(detailSlot, revision),
                },
              }))}
            spatial
          />
        </>
      )}
    </GlassSaveSheet>
  );
}
