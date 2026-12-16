import type { SaveData } from '@ogm/contracts/browser';

import type { SaveSlotId } from '../../features/editor/hud/saves';
import { SaveRecoverySheet } from './SaveRecoverySheet';
import { SaveSlotsSheet } from './SaveSlotsSheet';
import type { SaveRecoveryApi } from './save-recovery';
import type { usePlatformSaves } from './usePlatformSaves';

export type PlatformSaveRecovery = {
  accountLabel: string;
  restart(save: SaveData<unknown>, confirm: () => Promise<void>): Promise<void>;
};

export function PlatformSavePanel({
  model,
  recovery,
  gameTitle,
  detailSlot,
  busy,
  loadDisabled,
  saveDisabled,
  manualAutoSave,
  onOpenSlot,
  onBack,
  onClose,
  onResume,
}: {
  model: ReturnType<typeof usePlatformSaves>;
  recovery?: { api: SaveRecoveryApi; accountLabel: string };
  gameTitle?: string;
  detailSlot?: SaveSlotId;
  busy: boolean;
  loadDisabled: boolean;
  saveDisabled: boolean;
  manualAutoSave: boolean;
  onOpenSlot(slot: SaveSlotId | undefined): void;
  onBack(): void;
  onClose(): void;
  onResume(): void;
}) {
  if (recovery)
    return (
      <SaveRecoverySheet
        recovery={recovery.api}
        accountLabel={recovery.accountLabel}
        gameTitle={gameTitle ?? 'This game'}
        busy={busy}
        loadDisabled={loadDisabled}
        onRestore={async (source) => model.restoreCopy(source)}
        onBack={onBack}
        onClose={onClose}
      />
    );
  if (!model.slots) return null;
  return (
    <SaveSlotsSheet
      slots={model.slots}
      historyThumbnails={model.historyThumbnails}
      detailSlot={detailSlot}
      busy={busy}
      loadDisabled={loadDisabled}
      saveDisabled={saveDisabled}
      manualAutoSave={manualAutoSave}
      onOpenSlot={onOpenSlot}
      onLoad={(id, revision) => {
        void model.load(id, revision).then((loaded) => {
          if (loaded) onResume();
        });
      }}
      onSave={model.save}
      onBack={() => onOpenSlot(undefined)}
      onEscape={onBack}
      onClose={() => {
        onOpenSlot(undefined);
        onClose();
      }}
    />
  );
}
