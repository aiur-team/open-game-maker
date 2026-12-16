import type { SaveSlot } from '@ogm/contracts/browser';

import { GlassSaveHistory, GlassSaveSheet, GlassSaveSlot } from '../../components/glass';
import { saveSlotLabel, saveSlotLoadable, saveSlotOptions, type SaveSlotId } from '../../features/editor/hud/saves';

import { BuildLabel, RevisionLabel, SaveTime, statusLabels } from './save-display';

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
