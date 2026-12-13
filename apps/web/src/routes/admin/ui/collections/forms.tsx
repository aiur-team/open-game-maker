import { mountTextEntry } from '@gm/host';
import { useEffect, useRef, useState } from 'react';

import {
  GlassButton,
  GlassCheckbox,
  GlassField,
  GlassInput,
  GlassNoteField,
  GlassSelect,
  GlassSelectionDots,
  GlassSwitch,
  GlassTextarea,
} from '../../../../components/glass';
import { SLIDER_ENTRY } from '../canvas-catalogue';
import { ActivityColumnsDemo, ActivityViewsDemo, lib, Row, SegmentedDemo, type Collection } from './shared';

function TextEntryDemo() {
  const container = useRef<HTMLDivElement>(null);
  const session = useRef<ReturnType<typeof mountTextEntry>>(null);
  useEffect(() => () => session.current?.dispose(), []);

  return (
    <div ref={container}>
      <GlassButton
        onClick={() => {
          if (!container.current || session.current) return;
          session.current = mountTextEntry(container.current, { kind: 'initials', maxLength: 3, initial: 'KE' }, () => {
            session.current = null;
          });
        }}
      >
        Open text entry
      </GlassButton>
    </div>
  );
}

function SwitchDemo() {
  const [on, setOn] = useState(true);
  const [off, setOff] = useState(false);
  return (
    <Row>
      <GlassSwitch aria-label="On" checked={on} onCheckedChange={setOn} />
      <GlassSwitch aria-label="Off" checked={off} onCheckedChange={setOff} />
      <GlassSwitch aria-label="Disabled" checked={false} onCheckedChange={() => undefined} disabled />
    </Row>
  );
}

function NoteFieldDemo() {
  const [note, setNote] = useState('');
  const [again, setAgain] = useState(false);
  return (
    <GlassNoteField label="Note (optional)" labelVisible value={note} onChange={(event) => setNote(event.target.value)}>
      <GlassCheckbox label="Re-review" checked={again} onChange={(event) => setAgain(event.target.checked)} />
    </GlassNoteField>
  );
}

export const FORMS_COLLECTION: Collection = {
  id: 'forms',
  title: 'Forms',
  rule: 'Every field has a GlassField label. Text in GlassInput/GlassTextarea, few fixed choices in GlassSegmented, many in GlassSelect.',
  entries: [
    {
      id: 'glass-field',
      name: 'GlassField + GlassInput',
      status: 'preferred',
      rule: 'One-line text, with its label.',
      importLine: lib('GlassField', 'GlassInput'),
      exports: ['GlassField', 'GlassInput'],
      material: 'glass',
      demo: () => (
        <GlassField id="ui-demo-name" label="Name">
          <GlassInput id="ui-demo-name" placeholder="Your name" />
        </GlassField>
      ),
    },
    {
      id: 'glass-textarea',
      name: 'GlassTextarea',
      status: 'use',
      rule: 'Several lines of text that are not a chat message (chat uses the aiur composer).',
      importLine: lib('GlassTextarea'),
      exports: ['GlassTextarea'],
      material: 'glass',
      demo: () => <GlassTextarea aria-label="Notes" rows={3} placeholder="Notes" />,
    },
    {
      id: 'handheld-text-entry',
      name: 'Handheld text entry',
      status: 'use',
      rule: 'Host-owned entry for initials, names and codes with a controller, keyboard or touch.',
      importLine: "import { mountTextEntry } from '@gm/host';",
      exports: [],
      material: 'glass',
      demo: () => <TextEntryDemo />,
    },
    {
      id: 'glass-note-field',
      name: 'GlassNoteField',
      status: 'use',
      rule: 'A review note with its Re-review checkbox or dictate button in one rounded box.',
      importLine: lib('GlassNoteField'),
      exports: ['GlassNoteField'],
      material: 'glass',
      demo: () => <NoteFieldDemo />,
    },
    {
      id: 'glass-select',
      name: 'GlassSelect',
      status: 'preferred',
      rule: 'More than four fixed choices. Account selects can show an avatar and an inline field error.',
      importLine: lib('GlassSelect'),
      exports: ['GlassSelect'],
      material: 'glass',
      demo: () => (
        <GlassField id="ui-demo-owner" label="Owner" error="Pick a maker or admin.">
          <GlassSelect
            id="ui-demo-owner"
            defaultValue="player"
            avatar={{ initial: 'P', tone: 'go' }}
            aria-invalid="true"
            aria-describedby="ui-demo-owner-error"
          >
            <option value="player">Player</option>
            <option value="maker">Maker</option>
            <option value="admin">Admin</option>
          </GlassSelect>
        </GlassField>
      ),
    },
    {
      id: 'glass-segmented',
      name: 'GlassSegmented',
      status: 'preferred',
      rule: 'Two to four visible choices. rim="glass" uses the shared glass edge. The catalogue variant uses the blue track selection.',
      importLine: lib('GlassSegmented'),
      exports: ['GlassSegmented'],
      material: 'glass',
      demo: () => (
        <div className="ui-demo-stack">
          <SegmentedDemo label="Sections" rim="glass" />
          <ActivityViewsDemo />
          <ActivityColumnsDemo />
        </div>
      ),
    },
    {
      id: 'glass-switch',
      name: 'GlassSwitch',
      status: 'preferred',
      rule: 'A setting that applies at once.',
      importLine: lib('GlassSwitch'),
      exports: ['GlassSwitch'],
      material: 'glass',
      demo: () => <SwitchDemo />,
    },
    {
      id: 'glass-checkbox',
      name: 'GlassCheckbox',
      status: 'use',
      rule: 'Ticking items in a list or a form that is saved later; a live setting is a GlassSwitch.',
      importLine: lib('GlassCheckbox'),
      exports: ['GlassCheckbox'],
      material: 'glass',
      demo: () => (
        <Row>
          <GlassCheckbox label="Music" defaultChecked />
          <GlassCheckbox label="Effects" />
        </Row>
      ),
    },
    {
      id: 'glass-selection-dots',
      name: 'GlassSelectionDots',
      status: 'use',
      rule: 'Show how many choices are selected out of a fixed limit.',
      importLine: lib('GlassSelectionDots'),
      exports: ['GlassSelectionDots'],
      material: 'glass',
      demo: () => <GlassSelectionDots count={2} max={3} />,
    },
    SLIDER_ENTRY,
  ],
};
