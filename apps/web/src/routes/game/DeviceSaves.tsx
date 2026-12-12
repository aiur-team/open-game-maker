import { useId, type Ref } from 'react';

import type { SaveImport, SaveSlot } from '@ogm/contracts/browser';

import { GlassButton, GlassOrb, GlassPane, GlassRow, GlassSheet } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { saveDisplayDate, saveSlotLoadable, saveSlotOptions, type SaveSlotId } from '../../features/editor/hud/saves';
import './device-saves.css';

export function DeviceSaves({
  imports,
  slots,
  selectedSlot,
  manualSaveSlots,
  manualLoadDisabled,
  busy,
  closeLocked,
  closeRef,
  onClose,
  onResolve,
  onSelect,
  onLoad,
}: {
  imports: SaveImport[];
  slots: SaveSlot[];
  selectedSlot: SaveSlotId;
  manualSaveSlots: boolean;
  manualLoadDisabled: boolean;
  busy: boolean;
  closeLocked: boolean;
  closeRef: Ref<HTMLButtonElement>;
  onClose(): void;
  onResolve(id: string, action: 'use' | 'dismiss'): void;
  onSelect(id: SaveSlotId): void;
  onLoad(id: SaveSlotId): void;
}) {
  const heading = useId();
  const options = saveSlotOptions(slots);
  return (
    <GlassSheet
      className="platform-pause-dialog platform-device-saves"
      modal
      aria-labelledby={heading}
      data-studio-menu-boundary
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        onClose();
      }}
    >
      <header className="device-saves-head">
        <h2 id={heading}>Saves</h2>
        <GlassOrb ref={closeRef} aria-label="Close" size="sm" onClick={onClose} aria-disabled={closeLocked}>
          <Icon name="close" />
        </GlassOrb>
      </header>
      <div className="device-saves-body">
        {imports.map((item) => (
          <article key={item.id}>
            <GlassPane variant="card" className="device-save-card">
              <div className="device-save-summary">
                <span className="device-save-icon" aria-hidden="true">
                  <svg
                    viewBox="0 0 48 48"
                    width="26"
                    height="26"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <rect x="11" y="4" width="26" height="19" rx="3" />
                    <rect x="11" y="25" width="26" height="19" rx="3" />
                    <path d="M17 31v6M14 34h6" />
                  </svg>
                </span>
                <div className="device-save-copy">
                  <h3 className="device-save-title">From {item.deviceName}</h3>
                  <span className="device-save-detail">
                    {slotName(item.slotId)} · <SaveDate value={item.savedAt} /> · v{item.schema}
                  </span>
                </div>
              </div>
              <div className="device-save-actions">
                <GlassButton size="sm" compactAction disabled={busy} onClick={() => onResolve(item.id, 'dismiss')}>
                  Dismiss
                </GlassButton>
                <GlassButton
                  tone="go"
                  size="sm"
                  compactAction
                  disabled={busy}
                  onClick={() => onResolve(item.id, 'use')}
                >
                  Use
                </GlassButton>
              </div>
            </GlassPane>
          </article>
        ))}
        {manualLoadDisabled ? (
          <p className="device-save-detail" role="status">
            Update game to load
          </p>
        ) : null}
        <GlassPane variant="card" role="group" aria-label="Save slots">
          {options
            .filter(({ id, slot }) => manualSaveSlots || id === 'auto' || slot !== undefined)
            .map(({ id, slot }) => {
              const label = slot?.label ?? slotName(id);
              const details = (
                <span className="device-save-copy">
                  <span className="device-save-title">{label}</span>
                  {slot?.savedAt ? (
                    <span className="device-save-detail">
                      <SaveDate value={slot.savedAt} /> · r{slot.headRevision}
                    </span>
                  ) : null}
                </span>
              );
              return (
                <GlassRow joined key={id}>
                  {manualSaveSlots ? (
                    <GlassButton
                      tone="ghost"
                      size="sm"
                      embedded
                      className="device-save-select"
                      aria-label={`Select ${label} for saves`}
                      aria-pressed={selectedSlot === id}
                      disabled={busy}
                      onClick={() => onSelect(id)}
                    >
                      {slot?.thumbnail ? <img src={slot.thumbnail} alt="" /> : null}
                      {details}
                    </GlassButton>
                  ) : (
                    details
                  )}
                  <GlassButton
                    tone="go"
                    size="sm"
                    compactAction
                    aria-label={`Load ${label}`}
                    disabled={busy || manualLoadDisabled || !saveSlotLoadable(slot)}
                    onClick={() => onLoad(id)}
                  >
                    Load
                  </GlassButton>
                </GlassRow>
              );
            })}
        </GlassPane>
      </div>
    </GlassSheet>
  );
}

function slotName(slot: SaveSlotId): string {
  return slot === 'auto' ? 'Auto save' : `Slot ${slot}`;
}

function SaveDate({ value }: { value: string }) {
  return <time dateTime={value}>{saveDisplayDate(value)}</time>;
}
