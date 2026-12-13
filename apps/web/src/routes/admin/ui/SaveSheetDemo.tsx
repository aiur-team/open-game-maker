import { useState } from 'react';

import { GlassButton, GlassSaveHistory, GlassSaveSheet, GlassSaveSlot } from '../../../components/glass';

export function SaveSheetDemo() {
  const [open, setOpen] = useState(false);
  const [slot, setSlot] = useState(false);
  const sampleShot = '/proto/art/goblin-play.webp';
  const sampleAction = (label: string, disabled?: boolean) => ({ label, disabled, run: () => undefined });
  const close = () => {
    setSlot(false);
    setOpen(false);
  };
  return (
    <>
      <GlassButton onClick={() => setOpen(true)}>Open saves</GlassButton>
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
