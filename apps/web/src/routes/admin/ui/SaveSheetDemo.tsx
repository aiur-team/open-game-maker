import { useState } from 'react';

import {
  GlassButton,
  GlassSaveButton,
  GlassSaveEntry,
  GlassSaveHistory,
  GlassSaveSheet,
  GlassSaveSlot,
} from '../../../components/glass';

export function SaveSheetDemo() {
  const [open, setOpen] = useState(false);
  const [slot, setSlot] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const sampleShot = '/proto/art/goblin-play.webp';
  const sampleAction = (label: string, disabled?: boolean) => ({ label, disabled, run: () => undefined });
  const close = () => {
    setSlot(false);
    setOpen(false);
  };
  return (
    <>
      <GlassButton onClick={() => setOpen(true)}>Open saves</GlassButton>
      <GlassButton onClick={() => setRecovery(true)}>Open save recovery</GlassButton>
      {recovery && (
        <GlassSaveSheet title="Save conflict" onClose={() => setRecovery(false)} contentSized>
          <p className="ogm-save-notice">Both copies are kept. Loading replaces unsaved progress.</p>
          <div className="ogm-save-history-list">
            <GlassSaveEntry
              thumbnail={sampleShot}
              title="Today, 09:10"
              detail="Synced · v14"
              action={
                <GlassSaveButton tone="go" spatial onClick={() => setRecovery(false)}>
                  Load
                </GlassSaveButton>
              }
            />
          </div>
        </GlassSaveSheet>
      )}
      {open && (
        <GlassSaveSheet
          title={slot ? 'History' : 'Saves'}
          onBack={slot ? () => setSlot(false) : undefined}
          onClose={close}
        >
          {slot ? (
            <>
              <GlassSaveSlot
                thumbnail={sampleShot}
                title="Today, 09:10"
                detail="v14 · revision 6"
                save={sampleAction('Save here')}
                load={sampleAction('Load Slot 1')}
                expanded
                spatial
              />
              <GlassSaveHistory
                entries={[
                  {
                    id: 5,
                    title: 'Yesterday, 21:44',
                    detail: 'v14 · revision 5',
                    thumbnail: sampleShot,
                    load: sampleAction('Load revision 5'),
                  },
                ]}
                spatial
              />
            </>
          ) : (
            <div data-part="slots">
              <GlassSaveSlot
                thumbnail={sampleShot}
                title="Today, 09:10"
                detail="Auto save · v14"
                open={{ label: 'Open Slot 1', run: () => setSlot(true) }}
                save={sampleAction('Save to Slot 1')}
                load={sampleAction('Load Slot 1')}
                spatial
              />
              <GlassSaveSlot
                thumbnail={sampleShot}
                title="Mon, 21:05"
                detail="v13"
                status="Updates on load"
                save={sampleAction('Save to Slot 2')}
                load={sampleAction('Load Slot 2')}
                spatial
              />
              <GlassSaveSlot
                title="2 Nov"
                detail="v9"
                status="Too old"
                state="unavailable"
                save={sampleAction('Save to Slot 3')}
                load={sampleAction('Load Slot 3', true)}
                spatial
              />
            </div>
          )}
        </GlassSaveSheet>
      )}
    </>
  );
}
