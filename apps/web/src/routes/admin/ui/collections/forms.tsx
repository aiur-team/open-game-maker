import { mountTextEntry } from '@gm/host';
import { useEffect, useRef, useState } from 'react';

import {
  GlassBoardButton,
  GlassBoardInput,
  GlassButton,
  GlassCheckbox,
  GlassField,
  GlassInput,
  GlassNoteField,
  GlassPane,
  GlassRange,
  GlassSelect,
  GlassSwitch,
  GlassTextarea,
} from '../../../../components/glass';
import { BoardPageDemo, SLIDER_ENTRY } from '../canvas-catalogue';
import { ColumnsDemo, CurveDemo } from '../curve-demo';
import { ActivityViewsDemo, lib, Row, SegmentedDemo, type Collection } from './shared';

function TextEntryDemo() {
  const container = useRef<HTMLDivElement>(null);
  const session = useRef<ReturnType<typeof mountTextEntry>>(null);
  useEffect(() => () => session.current?.dispose(), []);
  const open = (input: 'gamepad' | 'touch' | 'keyboard') => {
    if (!container.current || session.current) return;
    const done = () => {
      session.current = null;
    };
    const request = { kind: 'initials', maxLength: 3, initial: 'KE' } as const;
    session.current = mountTextEntry(container.current, request, done, { input });
  };

  return (
    <div ref={container}>
      <Row>
        <GlassButton onClick={() => open('gamepad')}>Controller</GlassButton>
        <GlassButton onClick={() => open('touch')}>Touch</GlassButton>
        <GlassButton onClick={() => open('keyboard')}>Keyboard</GlassButton>
      </Row>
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
      <GlassSwitch aria-label="Canvas" material="canvas" checked={off} onCheckedChange={setOff} />
      <GlassSwitch aria-label="Disabled" checked={false} onCheckedChange={() => undefined} disabled />
    </Row>
  );
}

function NoteFieldDemo() {
  const [note, setNote] = useState('');
  const [again, setAgain] = useState(false);
  return (
    <GlassNoteField
      label="Note (optional)"
      presentation="review"
      placeholder="Add a note"
      rows={1}
      value={note}
      onChange={(event) => setNote(event.target.value)}
    >
      <GlassCheckbox label="Re-review" checked={again} onChange={(event) => setAgain(event.target.checked)} />
    </GlassNoteField>
  );
}

function RangeDemo() {
  const [[low, high], setFloors] = useState<[number, number]>([2, 5]);
  return (
    <GlassRange
      label="Floors"
      min={1}
      max={9}
      value={[low, high]}
      displayValue={low === high ? low : `${low}–${high}`}
      onValueChange={setFloors}
    />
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
      material: 'flat',
      demo: () => (
        <GlassField id="ui-demo-name" label="Name">
          <GlassInput id="ui-demo-name" placeholder="Your name" />
        </GlassField>
      ),
    },
    {
      id: 'glass-curve',
      name: 'GlassCurve',
      status: 'use',
      rule: 'One number for each level, lap or wave, in a GlassDevControl with `wide`. A tap picks a point, a drag up or down changes it.',
      importLine: lib('GlassCurve', 'curvePoint'),
      exports: ['GlassCurve', 'curvePoint'],
      material: 'flat',
      demo: () => <CurveDemo />,
    },
    {
      id: 'glass-columns',
      name: 'GlassColumns',
      status: 'use',
      rule: 'Which column of a table to show: a bar for up to four, chips for more.',
      importLine: lib('GlassColumns'),
      exports: ['GlassColumns'],
      material: 'flat',
      demo: () => (
        <>
          <ColumnsDemo count={2} />
          <ColumnsDemo count={5} />
        </>
      ),
    },
    {
      id: 'glass-board-controls',
      name: 'GlassBoardButton + GlassBoardInput',
      status: 'use',
      rule: 'Only for a screen ported 1:1 from a Claude Design board, inside a "g" board root (sign-in). Pass the board classes (go, lg, block, light). Everywhere else use GlassButton and GlassInput.',
      importLine: lib('GlassBoardButton', 'GlassBoardInput'),
      exports: ['GlassBoardButton', 'GlassBoardInput'],
      material: 'glass',
      demo: () => (
        <div className="g rim" style={{ display: 'grid', gap: 12, padding: 16 }}>
          <GlassBoardInput aria-label="Email" type="email" />
          <GlassBoardButton className="btn go lg block">Send sign-in link</GlassBoardButton>
          <GlassBoardButton className="btn lg block light">Use a passkey</GlassBoardButton>
        </div>
      ),
    },
    {
      id: 'glass-input-flat',
      name: 'GlassInput (flat)',
      status: 'use',
      rule: 'A borderless field for use inside a glass card.',
      importLine: lib('GlassField', 'GlassInput'),
      exports: ['GlassField', 'GlassInput'],
      material: 'flat',
      demo: () => (
        <GlassPane>
          <GlassField id="ui-demo-email" label="Email">
            <GlassInput id="ui-demo-email" type="email" variant="flat" placeholder="name@example.com" />
          </GlassField>
        </GlassPane>
      ),
    },
    {
      id: 'glass-input-plain',
      name: 'GlassInput (plain)',
      status: 'use',
      rule: 'The browser’s own field, for a colour.',
      importLine: lib('GlassInput'),
      exports: ['GlassInput'],
      material: 'flat',
      demo: () => <GlassInput aria-label="Colour" type="color" variant="plain" />,
    },
    {
      id: 'glass-textarea',
      name: 'GlassTextarea',
      status: 'use',
      rule: 'Several lines of text that are not a chat message (chat uses the aiur composer).',
      importLine: lib('GlassTextarea'),
      exports: ['GlassTextarea'],
      material: 'flat',
      demo: () => <GlassTextarea aria-label="Notes" rows={3} placeholder="Notes" />,
    },
    {
      id: 'handheld-text-entry',
      name: 'Handheld text entry',
      status: 'use',
      rule: 'Host-owned entry for initials, names and codes: one field, with letters below it only for a controller.',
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
      material: 'flat',
      demo: () => <NoteFieldDemo />,
    },
    {
      id: 'glass-select',
      name: 'GlassSelect',
      status: 'preferred',
      rule: 'More than four fixed choices. Account selects can show an avatar and an inline field error. Use appearance="scope" for game scope with an optional cover.',
      importLine: lib('GlassSelect'),
      exports: ['GlassSelect'],
      material: 'flat',
      demo: () => (
        <div className="ui-demo-stack">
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
          <GlassSelect appearance="scope" image="/proto/art/goblin-play.webp" aria-label="Game" defaultValue="goblin">
            <option value="all">All my games</option>
            <option value="goblin">Goblin Cellar</option>
          </GlassSelect>
        </div>
      ),
    },
    {
      id: 'glass-segmented',
      name: 'GlassSegmented',
      status: 'preferred',
      rule: 'Two to four choices. Use rim="glass" for the shared glass edge, the flat blue track for User Type, the catalogue variant for the Asset Browser, and the icon or dot appearances for Activity views and board columns. Use touch-icons for 44px icon targets. material="canvas" is the plain edge of a board without the glass rim (Settings).',
      importLine: lib('GlassSegmented'),
      exports: ['GlassSegmented'],
      material: 'glass',
      demo: () => (
        <div className="ui-demo-stack">
          <SegmentedDemo label="Sections" />
          <SegmentedDemo label="Glass-rim sections" rim="glass" />
          <SegmentedDemo label="Flat blue selection" tone="info" variant="flat" block />
          <SegmentedDemo label="Catalogue selection" variant="catalogue" />
          <SegmentedDemo label="Plain edge" material="canvas" />
          <ActivityViewsDemo />
          <ActivityViewsDemo touch />
          <BoardPageDemo />
        </div>
      ),
    },
    {
      id: 'glass-switch',
      name: 'GlassSwitch',
      status: 'preferred',
      rule: 'A setting that applies at once. material="canvas" is the darker switch of a board without the glass rim (Settings).',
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
    SLIDER_ENTRY,
    {
      id: 'glass-range',
      name: 'GlassRange',
      status: 'use',
      rule: 'A slider with two ends, for a span such as the floors a scene plays on.',
      importLine: lib('GlassRange'),
      exports: ['GlassRange'],
      material: 'flat',
      demo: () => <RangeDemo />,
    },
  ],
};
