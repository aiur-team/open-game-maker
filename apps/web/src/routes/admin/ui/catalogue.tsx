import { mountTextEntry } from '@gm/host';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { Icon } from '../../../components/Icon';
import { Pill } from '../../../components/Pill';
import {
  AssetTile,
  AudioAssetTile,
  CatalogueChip,
  CatalogueIcon,
  CatalogueScopeTile,
  CatalogueSearch,
  GlassActivityBanner,
  GlassActivityRow,
  GlassAssetBrowser,
  GlassAssetChip,
  GlassButton,
  GlassChatMessage,
  GlassComposerCost,
  GlassCheckbox,
  GlassChoice,
  GlassCover,
  GlassScrollParallax,
  GlassDialog,
  GlassField,
  GlassInput,
  GlassMenu,
  GlassMenuItem,
  GlassNoteField,
  GlassOption,
  GlassOrb,
  GlassPane,
  GlassPictureChoice,
  GlassPlayButton,
  GlassProgress,
  GlassResourceChip,
  GlassResourceMeter,
  GlassRow,
  GlassSegmented,
  GlassSelectionDots,
  GlassSelect,
  GlassSheet,
  GlassStatus,
  GlassSwitch,
  GlassTag,
  GlassTextarea,
  GlassToast,
  LicenceBadge,
  UsedInBadge,
  type AssetBrowserItem,
} from '../../../components/glass';
import {
  BoardPageDemo,
  CHAT_STEP_ENTRY,
  EDITOR_COLLECTION,
  EMPTY_STATE_ENTRY,
  NEW_GAME_COLLECTION,
  SLIDER_ENTRY,
  TIMELINE_SPAN_ENTRY,
  WORK_CARD_ENTRY,
} from './canvas-catalogue';
import { EditorPickerDemo } from './EditorPickerDemo';
import { VOICE_LIVE_ENTRY } from './voice-catalogue';
import { SaveSheetDemo } from './SaveSheetDemo';

/*
 * The UI library catalogue (core #2422): every shared component, grouped into collections Kevin and agents can link
 * to (/admin/ui#<collection>). Order is opinion: the preferred component of a collection comes first. A new export of
 * components/glass must be listed here (catalogue.test.ts fails otherwise).
 */
export type Status = 'preferred' | 'use' | 'discouraged' | 'deprecated';
export type Entry = {
  id: string;
  name: string;
  status: Status;
  /** When to use it, or what to use instead. */
  rule: string;
  importLine: string;
  /** Library exports this entry covers. */
  exports: string[];
  /** Glass (chrome) or flat (content). */
  material: 'glass' | 'flat';
  demo?: () => ReactNode;
};
export type Collection = { id: string; title: string; rule: string; entries: Entry[] };

const lib = (...names: string[]) => `import { ${names.join(', ')} } from '../components/glass';`;
const mineral = <img src="/resources/minerals.svg" alt="" width={16} height={16} />;
const gas = <img src="/resources/gas.svg" alt="" width={16} height={16} />;

function Row({ children }: { children: ReactNode }) {
  return <div className="ui-demo-row">{children}</div>;
}

function CatalogueSearchDemo() {
  const [query, setQuery] = useState('Serif');
  return <CatalogueSearch value={query} onChange={setQuery} clearLabel="Clear font search" />;
}

function AssetBrowserDemo() {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<readonly AssetBrowserItem[]>([]);
  const [review, setReview] = useState<Pick<AssetBrowserItem, 'review' | 'note'>>({});
  return (
    <div className="ui-demo-asset-browser">
      <GlassAssetBrowser
        breadcrumbs={[
          { id: 'assets', label: 'Assets', onClick: () => setOpen(false) },
          ...(open ? [{ id: 'visual', label: 'Visual', onClick: () => setOpen(true) }] : []),
        ]}
        categories={
          open
            ? undefined
            : [
                {
                  id: 'visual',
                  label: 'Visual',
                  subtitle: 'Kenney Mini Dungeon',
                  count: 1,
                  thumb: { src: '/proto/art/dungeon.png' },
                  onClick: () => setOpen(true),
                },
              ]
        }
        groups={
          open
            ? [
                {
                  id: 'dungeon',
                  label: 'Kenney Mini Dungeon',
                  items: [{ id: 'dungeon', name: 'Dungeon', image: '/proto/art/dungeon.png', license: 'CC0' }],
                },
              ]
            : undefined
        }
        selected={selected}
        itemReview={(item) => ({
          title: item.name,
          vote: review.review ?? undefined,
          note: review.note,
          canAllow: true,
          onApply: (vote, note) =>
            setReview((prior) => ({
              review: vote === undefined ? prior.review : vote,
              note: note === undefined ? prior.note : note,
            })),
        })}
        reviewTotals={{ up: Number(review.review === 'want'), down: Number(review.review === 'avoid') }}
        onToggle={(item) => setSelected((current) => (current.length ? [] : [item]))}
        onClear={() => setSelected([])}
        onAttach={() => setSelected([])}
      />
      <AudioBrowserDemo />
    </div>
  );
}

const demoTrack: AssetBrowserItem = {
  id: 'overworld',
  name: 'Overworld',
  kind: 'music',
  audio: { duration: 98, waveform: [0.3, 0.8, 0.5, 0.6, 0.9, 0.4, 0.7, 0.5, 0.8, 0.3] },
};

function AudioBrowserDemo() {
  const [selected, setSelected] = useState(false);
  const toggle = () => setSelected((current) => !current);
  return (
    <GlassAssetBrowser
      surface="newgame"
      audioLayout
      breadcrumbs={[{ id: 'music', label: 'Music', onClick: () => undefined }]}
      tracks={[demoTrack]}
      albums={[{ id: 'pixel', title: 'Pixel Soundtrack', count: 1, tracks: [demoTrack], selected, onToggle: toggle }]}
      selected={selected ? [demoTrack] : []}
      onToggle={toggle}
      onClear={() => setSelected(false)}
    />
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

function ScopeTileDemo() {
  const [state, setState] = useState<'included' | 'excluded'>();
  return (
    <div className="ui-demo-tile">
      <CatalogueScopeTile
        title="Kenney"
        subtitle="1 pack"
        description="1 pack"
        images={[{ src: '/proto/art/dungeon.png' }]}
        state={state}
        onClick={() => setState(state === undefined ? 'included' : state === 'included' ? 'excluded' : undefined)}
      />
    </div>
  );
}

function SegmentedDemo({ label, rim }: { label: string; rim?: 'line' | 'glass' }) {
  const [value, setValue] = useState('a');
  return (
    <GlassSegmented
      label={label}
      rim={rim}
      value={value}
      onValueChange={setValue}
      options={[
        { value: 'a', label: 'Games' },
        { value: 'b', label: 'Reviews' },
        { value: 'c', label: 'Activity' },
      ]}
    />
  );
}

function ActivityViewsDemo() {
  const [value, setValue] = useState('list');
  return (
    <GlassSegmented
      label="View"
      appearance="icons"
      value={value}
      onValueChange={setValue}
      options={[
        { value: 'list', label: <Icon name="activityList" />, ariaLabel: 'List' },
        { value: 'board', label: <Icon name="activityBoard" />, ariaLabel: 'Board' },
        { value: 'timeline', label: <Icon name="activityTimeline" />, ariaLabel: 'Timeline' },
      ]}
    />
  );
}

function OptionDemo() {
  const [picked, setPicked] = useState('rpg');
  return (
    <Row>
      {(['rpg', 'puzzle', 'racing'] as const).map((name) => (
        <GlassOption
          key={name}
          label={name === 'rpg' ? 'RPG' : name[0]!.toUpperCase() + name.slice(1)}
          icon={<Icon name={name === 'rpg' ? 'edit' : `ng-${name}`} />}
          selected={picked === name}
          accent="create"
          onClick={() => setPicked(name)}
        />
      ))}
      <GlassOption
        label="Solo"
        icon={<Icon name="ng-single" />}
        material="catalogue"
        catalogueSize="tall"
        accent="info"
        selected={picked === 'solo'}
        onClick={() => setPicked('solo')}
      />
      <GlassOption
        label="Other"
        icon={<Icon name="ng-other" />}
        material="look"
        accent="info"
        selected={picked === 'other'}
        onClick={() => setPicked('other')}
      />
    </Row>
  );
}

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

function ChoiceDemo() {
  const [picked, setPicked] = useState('A');
  return (
    <div className="ui-demo-stack">
      {['A', 'B'].map((letter) => (
        <GlassChoice
          key={letter}
          aria-label={`Option ${letter}`}
          letter={letter}
          presentation="review"
          selected={picked === letter}
          onClick={() => setPicked(letter)}
        >
          <img src="/proto/art/goblin-fight.webp" alt="" />
        </GlassChoice>
      ))}
    </div>
  );
}

function PictureChoiceDemo() {
  const [picked, setPicked] = useState('dusk');
  return (
    <div className="ui-demo-row">
      {['dusk', 'dawn'].map((id) => (
        <GlassPictureChoice
          key={id}
          label={id === 'dusk' ? 'Cooler dusk' : 'Warm dawn'}
          media={<img src="/proto/art/goblin-fight.webp" alt="" />}
          detail={id === 'dawn' ? "Builder's pick" : undefined}
          selected={picked === id}
          onClick={() => setPicked(id)}
        />
      ))}
    </div>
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

function ScreenshotButtonDemo() {
  const [included, setIncluded] = useState(true);
  return (
    <GlassButton
      shape="screenshot"
      aria-label="Screenshot now"
      aria-pressed={included}
      onClick={() => setIncluded((value) => !value)}
      style={{ width: 100 }}
    >
      <img src="/proto/art/goblin-play.webp" alt="" />
      <b>now</b>
    </GlassButton>
  );
}

function DialogDemo() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <GlassButton onClick={() => setOpen(true)}>Open dialog</GlassButton>
      {open && (
        <GlassDialog title="Leave game?" onClose={() => setOpen(false)}>
          <Row>
            <GlassButton tone="ghost" onClick={() => setOpen(false)}>
              Stay
            </GlassButton>
            <GlassButton tone="danger" onClick={() => setOpen(false)}>
              Leave
            </GlassButton>
          </Row>
        </GlassDialog>
      )}
    </>
  );
}

export const COLLECTIONS: Collection[] = [
  {
    id: 'buttons',
    title: 'Buttons',
    rule: 'Use GlassButton for pills and GlassOrb for circles. Use GlassPlayButton to launch a game. Icon-only actions need an accessible label. Use one primary role colour and the light pill for the passkey option.',
    entries: [
      {
        id: 'glass-button',
        name: 'GlassButton',
        status: 'preferred',
        rule: 'A pill can show words or an icon with an accessible label. Use role colour on the main action, light for the passkey option, and glass otherwise. Use rim="tone" for the tone’s border and elevation, or labelStyle="body" for a body-text label. The compact-orb shape turns an icon pill round in short landscape. A toggle takes pressed (on is solid).',
        importLine: lib('GlassButton'),
        exports: ['GlassButton'],
        material: 'glass',
        demo: () => (
          <>
            <Row>
              <GlassButton>Edit</GlassButton>
              <GlassButton labelStyle="body">Mark opened</GlassButton>
              <GlassButton tone="create">Create</GlassButton>
              <GlassButton tone="danger">Delete</GlassButton>
            </Row>
            <Row>
              <GlassButton size="sm">Small</GlassButton>
              <GlassButton size="lg">Large</GlassButton>
              <GlassButton size="lg" compactLandscape>
                Compact in landscape
              </GlassButton>
              <GlassButton size="sheet">Sheet</GlassButton>
              <GlassButton disabled>Disabled</GlassButton>
            </Row>
            <Row>
              <GlassButton tone="glassy" accent="info">
                Glassy
              </GlassButton>
              <GlassButton tone="ghost" rim="tone">
                Ghost
              </GlassButton>
              <GlassButton tone="light">Use a passkey</GlassButton>
              <GlassButton shape="card">Card</GlassButton>
              <GlassButton tone="info" shape="compact-orb" aria-label="Next">
                <Icon name="arrowRight" />
              </GlassButton>
              <ScreenshotButtonDemo />
            </Row>
            <Row>
              <GlassButton size="sm" pressed>
                On
              </GlassButton>
              <GlassButton size="sm" pressed={false}>
                Off
              </GlassButton>
            </Row>
          </>
        ),
      },
      {
        id: 'glass-play-button',
        name: 'GlassPlayButton',
        status: 'preferred',
        rule: 'Starts a game or playable build. The filled triangle has the accessible name Play. Use to or href for navigation.',
        importLine: lib('GlassPlayButton'),
        exports: ['GlassPlayButton'],
        material: 'glass',
        demo: () => (
          <Row>
            <GlassPlayButton />
            <GlassPlayButton size="lg" disabled />
            <GlassPlayButton wide />
          </Row>
        ),
      },
      {
        id: 'glass-orb',
        name: 'GlassOrb',
        status: 'preferred',
        rule: 'Every icon-only circle (back, close, menu, mic). Needs aria-label; the icon is centred by construction. Use overArtwork for glass game controls. A toggle takes pressed (on is solid).',
        importLine: lib('GlassOrb'),
        exports: ['GlassOrb'],
        material: 'glass',
        demo: () => (
          <Row>
            <GlassOrb aria-label="Back" size="sm">
              <Icon name="arrowLeft" />
            </GlassOrb>
            <GlassOrb aria-label="Play menu" overArtwork>
              <CatalogueIcon name="menu" size={22} />
            </GlassOrb>
            <GlassOrb aria-label="Talk" size="lg" tone="live">
              <Icon name="mic" />
            </GlassOrb>
            <GlassOrb aria-label="Add" size="fab" tone="create">
              <Icon name="plus" />
            </GlassOrb>
            <GlassOrb aria-label="Reviews" badge={3}>
              <Icon name="reviews" />
            </GlassOrb>
            <GlassOrb aria-label="Filters open" tone="info">
              <Icon name="search" />
            </GlassOrb>
            <GlassOrb aria-label="Lighting" pressed>
              <Icon name="sun" />
            </GlassOrb>
          </Row>
        ),
      },
      {
        id: 'edit-icon',
        name: 'Edit pencil',
        status: 'preferred',
        rule: 'Use <Icon name="edit" /> for the pencil. Label icon-only Edit actions with aria-label="Edit".',
        importLine: "import { Icon } from '../components/Icon';",
        exports: [],
        material: 'glass',
        demo: () => (
          <Row>
            <GlassOrb aria-label="Edit">
              <Icon name="edit" />
            </GlassOrb>
          </Row>
        ),
      },
      {
        id: 'glass-option',
        name: 'GlassOption',
        status: 'use',
        rule: 'A pick among a few named options with an icon. Use the device material for tall handheld choices.',
        importLine: lib('GlassOption'),
        exports: ['GlassOption'],
        material: 'glass',
        demo: () => (
          <div className="ui-demo-stack">
            <OptionDemo />
            <Row>
              <GlassOption label="Steam Deck" icon={<Icon name="versus" />} accent="go" material="device" />
              <GlassOption
                label="Other handhelds"
                icon={<Icon name="versus" />}
                accent="go"
                material="device"
                aria-disabled="true"
                badge={<GlassStatus tone="wait">Soon</GlassStatus>}
              />
            </Row>
          </div>
        ),
      },
      {
        id: 'glass-choice',
        name: 'GlassChoice',
        status: 'use',
        rule: 'A pick among pictures, lettered A/B/C (review and mock picks).',
        importLine: lib('GlassChoice'),
        exports: ['GlassChoice'],
        material: 'glass',
        demo: () => <ChoiceDemo />,
      },
      {
        id: 'glass-picture-choice',
        name: 'GlassPictureChoice',
        status: 'use',
        rule: 'A pick among options shown as a picture over its label (Command options); pressed when answered.',
        importLine: lib('GlassPictureChoice'),
        exports: ['GlassPictureChoice'],
        material: 'glass',
        demo: () => <PictureChoiceDemo />,
      },
      {
        id: 'legacy-glass-control',
        name: '.glass-control (components/glass-controls.css)',
        status: 'deprecated',
        rule: 'Older circle and capsule controls of the studio menu. New work uses GlassOrb; both read the same rim token.',
        importLine: "import '../components/glass-controls.css';",
        exports: [],
        material: 'glass',
      },
      {
        id: 'raw-button',
        name: '<button> with screen CSS',
        status: 'deprecated',
        rule: 'Never style a raw button in a screen stylesheet; use GlassButton, GlassOrb or GlassMenuItem.',
        importLine: '–',
        exports: [],
        material: 'glass',
      },
    ],
  },
  {
    id: 'cards',
    title: 'Cards and panels',
    rule: 'Every surface that groups content is a GlassPane; a picture card is a GlassCover. Never a div with its own blur and border.',
    entries: [
      {
        id: 'glass-pane',
        name: 'GlassPane',
        status: 'preferred',
        rule: 'Cards, groups and floating panels. Use the card surface for content, strong for floating panels, and tint for a state.',
        importLine: lib('GlassPane'),
        exports: ['GlassPane'],
        material: 'glass',
        demo: () => (
          <Row>
            <GlassPane className="ui-demo-card">Pane</GlassPane>
            <GlassPane surface="card" className="ui-demo-card">
              Card
            </GlassPane>
            <GlassPane surface="well" className="ui-demo-card">
              Well{' '}
              <GlassStatus size="sm" tone="wait">
                3
              </GlassStatus>
            </GlassPane>
            <GlassPane strong className="ui-demo-card">
              Strong
            </GlassPane>
            <GlassPane tint="go" className="ui-demo-card">
              Tint
            </GlassPane>
          </Row>
        ),
      },
      WORK_CARD_ENTRY,
      {
        id: 'glass-menu-card',
        name: 'GlassMenuItem as card',
        status: 'use',
        rule: 'A card that opens a ticket. Pass a still when available, and use the attention rim for work that needs you.',
        importLine: lib('GlassMenuItem'),
        exports: [],
        material: 'glass',
        demo: () => <GlassMenuItem card={{ emphasis: 'attention' }}>Dusk and torch</GlassMenuItem>,
      },
      {
        id: 'glass-cover',
        name: 'GlassCover',
        status: 'preferred',
        rule: 'A game or asset shown by its picture, wide or phone aspect. Pass logo or logoInArt to show its title as artwork.',
        importLine: lib('GlassCover'),
        exports: ['GlassCover'],
        material: 'flat',
        demo: () => (
          <div className="ui-demo-cover">
            <GlassCover
              title="Open Game Maker"
              image="/proto/art/goblin-play.webp"
              logo="/brand/logo.webp"
              badges={<GlassTag>New</GlassTag>}
            />
          </div>
        ),
      },
      EMPTY_STATE_ENTRY,
      {
        id: 'glass-scroll-parallax',
        name: 'GlassScrollParallax',
        status: 'use',
        rule: 'Opt-in viewport motion for a card and its art; respects reduced motion.',
        importLine: lib('GlassScrollParallax'),
        exports: ['GlassScrollParallax'],
        material: 'flat',
        demo: () => (
          <GlassScrollParallax className="ui-demo-cover">
            <GlassCover data-parallax-card title="Goblin Cellar" image="/proto/art/goblin-play.webp" />
          </GlassScrollParallax>
        ),
      },
      {
        id: 'glass-activity-banner',
        name: 'GlassActivityBanner',
        status: 'use',
        rule: 'One line of live work that opens its detail (build running).',
        importLine: lib('GlassActivityBanner'),
        exports: ['GlassActivityBanner'],
        material: 'glass',
        demo: () => (
          <GlassActivityBanner endIcon={<Icon name="caretRight" />}>Building Goblin Cellar</GlassActivityBanner>
        ),
      },
    ],
  },
  {
    id: 'modals',
    title: 'Modals, sheets and menus',
    rule: 'A question that blocks is a GlassDialog; a panel that slides over is a GlassSheet; a list of actions is a GlassMenu.',
    entries: [
      {
        id: 'glass-dialog',
        name: 'GlassDialog',
        status: 'preferred',
        rule: 'Modal with focus trap and focus return. Never build a modal on components/Dialog directly.',
        importLine: lib('GlassDialog'),
        exports: ['GlassDialog'],
        material: 'glass',
        demo: () => <DialogDemo />,
      },
      {
        id: 'glass-sheet',
        name: 'GlassSheet',
        status: 'preferred',
        rule: 'Inset panel or phone tray (placement="bottom"). Supply modalTitleId when the sheet manages its own modal keyboard navigation.',
        importLine: lib('GlassSheet'),
        exports: ['GlassSheet'],
        material: 'glass',
        demo: () => (
          <div className="ui-demo-frame">
            <GlassSheet placement="bottom">
              <GlassMenuItem>Sheet row</GlassMenuItem>
            </GlassSheet>
          </div>
        ),
      },
      {
        id: 'glass-save-slots',
        name: 'GlassSaveSheet + GlassSaveSlot + GlassSaveHistory',
        status: 'use',
        rule: 'Show the current save slots over a playing game. A slot opens its current save and earlier revisions.',
        importLine: lib('GlassSaveSheet', 'GlassSaveSlot', 'GlassSaveHistory'),
        exports: ['GlassSaveSheet', 'GlassSaveSlot', 'GlassSaveHistory'],
        material: 'glass',
        demo: () => <SaveSheetDemo />,
      },
      {
        id: 'glass-menu',
        name: 'GlassMenu + GlassMenuItem',
        status: 'preferred',
        rule: 'Each action is a row button. Studio menus use the flat Glass row with a hairline edge. Use layout="list" to group divided rows inside a single list card.',
        importLine: lib('GlassMenu', 'GlassMenuItem'),
        exports: ['GlassMenu', 'GlassMenuItem'],
        material: 'glass',
        demo: () => (
          <div className="ui-demo-stack">
            <GlassMenu label="Game" className="ui-demo-menu">
              <GlassMenuItem className="ogm-studio-menu-item">
                <Icon name="menuActivity" className="ogm-menu-activity-icon" /> Activity
                <GlassTag className="ogm-menu-count" aria-hidden="true">
                  3
                </GlassTag>
              </GlassMenuItem>
              <GlassMenuItem className="ogm-studio-menu-item">
                <Icon name="menuSettings" /> Settings
              </GlassMenuItem>
              <GlassMenuItem className="ogm-studio-menu-item">
                <Icon name="menuAdmin" /> Admin
              </GlassMenuItem>
              <GlassMenuItem className="ogm-studio-menu-item ogm-menu-danger">
                <Icon name="menuSignOut" /> Sign out
              </GlassMenuItem>
            </GlassMenu>
            <GlassMenu label="Users" layout="list">
              <GlassMenuItem>Alexis</GlassMenuItem>
              <GlassMenuItem>Kim</GlassMenuItem>
            </GlassMenu>
          </div>
        ),
      },
    ],
  },
  {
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
        rule: 'More than four fixed choices. Account selects can show an avatar and an inline field error. Use appearance="scope" for game scope with an optional cover.',
        importLine: lib('GlassSelect'),
        exports: ['GlassSelect'],
        material: 'glass',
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
        rule: 'Two to four visible choices. rim="glass" uses the shared glass edge. The catalogue variant uses the blue track selection.',
        importLine: lib('GlassSegmented'),
        exports: ['GlassSegmented'],
        material: 'glass',
        demo: () => (
          <div className="ui-demo-stack">
            <SegmentedDemo label="Sections" rim="glass" />
            <ActivityViewsDemo />
            <BoardPageDemo />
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
      SLIDER_ENTRY,
    ],
  },
  {
    id: 'progress',
    title: 'Progress and status',
    rule: 'Progress is a GlassProgress bar with a human label; a state word is a GlassStatus; a label is a GlassTag.',
    entries: [
      {
        id: 'glass-progress',
        name: 'GlassProgress',
        status: 'preferred',
        rule: 'Every progress bar. Never a hand-made div bar.',
        importLine: lib('GlassProgress'),
        exports: ['GlassProgress'],
        material: 'glass',
        demo: () => (
          <div className="ui-demo-stack">
            <GlassProgress label="Building" value={62} />
            <GlassProgress label="Table progress" value={62} size="lg" />
            <GlassProgress label="Done" value={100} tone="done" />
            <GlassProgress label="Needs you" value={35} tone="you" />
          </div>
        ),
      },
      TIMELINE_SPAN_ENTRY,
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
      {
        id: 'glass-status',
        name: 'GlassStatus',
        status: 'preferred',
        rule: 'One state word on a row, or an emblem next to a completion heading.',
        importLine: lib('GlassStatus'),
        exports: ['GlassStatus'],
        material: 'glass',
        demo: () => (
          <Row>
            <GlassStatus tone="work">Working</GlassStatus>
            <GlassStatus tone="you">Needs you</GlassStatus>
            <GlassStatus tone="done">Done</GlassStatus>
            <GlassStatus tone="fail">Failed</GlassStatus>
            <GlassStatus tone="wait">Waiting</GlassStatus>
            <GlassStatus tone="done" emblem aria-label="Completed">
              <Icon name="check" />
            </GlassStatus>
          </Row>
        ),
      },
      {
        id: 'glass-tag',
        name: 'GlassTag',
        status: 'preferred',
        rule: 'A short label or chip (genre, New).',
        importLine: lib('GlassTag'),
        exports: ['GlassTag'],
        material: 'glass',
        demo: () => (
          <Row>
            <GlassTag>Roguelike</GlassTag>
            <GlassTag>Co-op</GlassTag>
            <GlassTag tone="danger">2 errors</GlassTag>
            <GlassTag size="sm">3</GlassTag>
          </Row>
        ),
      },
      {
        id: 'glass-activity-row',
        name: 'GlassActivityRow',
        status: 'use',
        rule: 'A job in a list, with its state and progress.',
        importLine: lib('GlassActivityRow'),
        exports: ['GlassActivityRow'],
        material: 'glass',
        demo: () => (
          <GlassActivityRow title="Spike traps" detail="About 4 min" progress={40} state="work" status="Working" />
        ),
      },
      {
        id: 'glass-toast',
        name: 'GlassToast',
        status: 'preferred',
        rule: 'A passing notice. A playable build includes a green Play orb.',
        importLine: lib('GlassToast'),
        exports: ['GlassToast'],
        material: 'glass',
        demo: () => (
          <Row>
            <GlassToast
              icon={<Icon name="toastReady" />}
              action={
                <GlassOrb tone="go" aria-label="Play Forest road">
                  <Icon name="toastPlay" />
                </GlassOrb>
              }
            >
              Forest road is ready to try
            </GlassToast>
          </Row>
        ),
      },
      {
        id: 'glass-resources',
        name: 'GlassResourceChip + GlassResourceMeter',
        status: 'use',
        rule: 'Minerals and Gas only.',
        importLine: lib('GlassResourceChip', 'GlassResourceMeter'),
        exports: ['GlassResourceChip', 'GlassResourceMeter'],
        material: 'glass',
        demo: () => (
          <div className="ui-demo-stack">
            <GlassResourceChip minerals={72} gas={8} mineralIcon={mineral} gasIcon={gas} />
            <GlassResourceMeter resource="minerals" value={72} icon={mineral} detail="Resets Monday" />
          </div>
        ),
      },
      {
        id: 'legacy-pill',
        name: 'Pill (components/Pill)',
        status: 'deprecated',
        rule: 'Use GlassTag.',
        importLine: "import { Pill } from '../components/Pill';",
        exports: [],
        material: 'glass',
        demo: () => <Pill>Old pill</Pill>,
      },
    ],
  },
  {
    id: 'navigation',
    title: 'Navigation and lists',
    rule: 'Back is a GlassOrb top left on every screen but title and live play; sections switch with GlassSegmented; list items are GlassRow.',
    entries: [
      {
        id: 'glass-row',
        name: 'GlassRow',
        status: 'preferred',
        rule: 'A row in a list (settings, users, versions). Use the card material for a rimmed guide or file row.',
        importLine: lib('GlassRow'),
        exports: ['GlassRow'],
        material: 'glass',
        demo: () => (
          <div className="ui-demo-stack">
            <GlassRow>
              <span>Music</span>
              <GlassTag>On</GlassTag>
            </GlassRow>
            <GlassRow>
              <span>Effects</span>
              <GlassTag>Off</GlassTag>
            </GlassRow>
            <GlassRow material="card">
              <Icon name="download" />
              <span>ogm-deck-install.desktop</span>
            </GlassRow>
          </div>
        ),
      },
      {
        id: 'glass-tabs',
        name: 'GlassSegmented as tabs',
        status: 'preferred',
        rule: 'Switching sections of one screen.',
        importLine: lib('GlassSegmented'),
        exports: [],
        material: 'glass',
        demo: () => <SegmentedDemo label="Sections" />,
      },
      {
        id: 'nav-back',
        name: 'Back and menu orbs',
        status: 'preferred',
        rule: 'GlassOrb with arrowLeft top left, menu top right.',
        importLine: lib('GlassOrb'),
        exports: [],
        material: 'glass',
        demo: () => (
          <div className="ui-demo-bar">
            <GlassOrb aria-label="Back">
              <Icon name="arrowLeft" />
            </GlassOrb>
            <GlassOrb aria-label="Menu">
              <Icon name="menu" />
            </GlassOrb>
          </div>
        ),
      },
    ],
  },
  {
    id: 'chat',
    title: 'Chat: flat content, glass chrome',
    rule: 'Message bubbles are flat solid fills (mine blue, theirs grey); the composer and floating buttons around them are glass.',
    entries: [
      {
        id: 'glass-chat-message',
        name: 'GlassChatMessage',
        status: 'preferred',
        rule: 'Every chat message. Flat: no rim, gloss or blur. `failed` outlines one that did not send.',
        importLine: lib('GlassChatMessage'),
        exports: ['GlassChatMessage'],
        material: 'flat',
        demo: () => (
          <div className="ui-demo-chat">
            <GlassChatMessage tone="agent">Spikes now guard the doors.</GlassChatMessage>
            <GlassChatMessage tone="self">Make them glow a bit</GlassChatMessage>
            <GlassChatMessage tone="system">Build started</GlassChatMessage>
            <GlassChatMessage tone="self" failed>
              Add a second door
            </GlassChatMessage>
          </div>
        ),
      },
      CHAT_STEP_ENTRY,
      {
        id: 'glass-composer',
        name: 'GlassComposerChrome',
        status: 'preferred',
        rule: 'Wraps the one aiur composer; never build another composer.',
        importLine: lib('GlassComposerChrome'),
        exports: ['GlassComposerChrome'],
        material: 'glass',
      },
      VOICE_LIVE_ENTRY,
      {
        id: 'glass-composer-cost',
        name: 'GlassComposerCost',
        status: 'use',
        rule: 'Show the estimate at the top right of an edit chat card and highlight the remaining allowance when it is too low.',
        importLine: lib('GlassComposerCost'),
        exports: ['GlassComposerCost'],
        material: 'flat',
        demo: () => (
          <div className="ui-demo-stack">
            <GlassComposerCost quote={{ cost: '2–4%' }} />
            <GlassComposerCost quote={{ cost: '12%', left: '8%' }} />
          </div>
        ),
      },
      {
        id: 'glass-asset-chip',
        name: 'GlassAssetChip',
        status: 'use',
        rule: 'A removable asset tag in a chat draft. The thumbnail stays local to the composer.',
        importLine: lib('GlassAssetChip'),
        exports: ['GlassAssetChip'],
        material: 'glass',
        demo: () => <GlassAssetChip label="Pine tree" onRemove={() => undefined} />,
      },
    ],
  },
  {
    id: 'assets',
    title: 'Asset catalogue',
    rule: 'Use the shared asset browser for catalogue, New Game, editor and chat. Shown live on /catalogue.',
    entries: [
      {
        id: 'asset-browser',
        name: 'GlassAssetBrowser',
        status: 'use',
        rule: 'Breadcrumbs, filters, visual cards, audio rows and selection actions. New Game also supports whole-album selection.',
        importLine: lib('GlassAssetBrowser'),
        exports: ['GlassAssetBrowser'],
        material: 'glass',
        demo: () => <AssetBrowserDemo />,
      },
      {
        id: 'asset-tile',
        name: 'AssetTile, CatalogueChip, LicenceBadge, UsedInBadge',
        status: 'use',
        rule: 'A pack or asset in a grid, with its licence and where it is used.',
        importLine: lib('AssetTile', 'CatalogueChip', 'LicenceBadge', 'UsedInBadge'),
        exports: ['AssetTile', 'CatalogueChip', 'LicenceBadge', 'UsedInBadge'],
        material: 'flat',
        demo: () => (
          <Row>
            <CatalogueChip>Dungeon</CatalogueChip>
            <CatalogueChip selected outlined>
              Serif
            </CatalogueChip>
            <LicenceBadge kind="CC0" />
            <UsedInBadge count={2} />
            <div className="ui-demo-tile">
              <AssetTile title="Dungeon" pack="Kenney Mini Dungeon" image="/proto/art/dungeon.png" licence="CC0" />
            </div>
          </Row>
        ),
      },
      {
        id: 'catalogue-scope-tile',
        name: 'CatalogueScopeTile',
        status: 'use',
        rule: 'Choose an artist or style with an artwork card. The check includes it, the minus excludes it, and the empty square clears the choice.',
        importLine: lib('CatalogueScopeTile'),
        exports: ['CatalogueScopeTile'],
        material: 'flat',
        demo: () => <ScopeTileDemo />,
      },
      {
        id: 'audio-asset-tile',
        name: 'AudioAssetTile',
        status: 'use',
        rule: 'A cached waveform and playback progress in an audio asset grid.',
        importLine: lib('AudioAssetTile'),
        exports: ['AudioAssetTile'],
        material: 'flat',
        demo: () => (
          <div className="ui-demo-tile">
            <AudioAssetTile
              title="Forest ambience"
              pack="Sound collection"
              kind="sfx"
              licence="In-game"
              peaks={[0.1, 0.3, 0.7, 0.4, 0.9, 0.5, 0.2, 0.6]}
              progress={0.4}
            />
          </div>
        ),
      },
      {
        id: 'catalogue-tools',
        name: 'CatalogueSearch, CatalogueIcon, CatalogueDetail',
        status: 'use',
        rule: 'Search, icons and the asset detail page. Pass clearLabel to offer a Clear action when the search contains text.',
        importLine: lib('CatalogueSearch', 'CatalogueIcon', 'CatalogueDetail'),
        exports: ['CatalogueSearch', 'CatalogueIcon', 'CatalogueDetail'],
        material: 'glass',
        demo: () => <CatalogueSearchDemo />,
      },
      {
        id: 'editor-picker-animation',
        name: 'EditorPicker · animation',
        status: 'use',
        rule: 'Compare and swap compatible clips in an animation slot.',
        importLine: lib('EditorPicker'),
        exports: ['EditorPicker'],
        material: 'glass',
        demo: () => <EditorPickerDemo kind="animation" />,
      },
      {
        id: 'editor-picker-music',
        name: 'EditorPicker · music',
        status: 'use',
        rule: 'Preview and swap tracks in a music slot.',
        importLine: lib('EditorPicker'),
        exports: [],
        material: 'glass',
        demo: () => <EditorPickerDemo kind="music" />,
      },
      {
        id: 'asset-previews',
        name: 'AnimationPreview, AudioPreview, MapPreview, ModelPreview, SheetPreview',
        status: 'use',
        rule: 'Previews of one asset by kind.',
        importLine: lib('AnimationPreview', 'AudioPreview', 'MapPreview', 'ModelPreview', 'SheetPreview'),
        exports: ['AnimationPreview', 'AudioPreview', 'MapPreview', 'ModelPreview', 'SheetPreview'],
        material: 'flat',
      },
      {
        id: 'asset-flag',
        name: 'GlassAssetFlag',
        status: 'use',
        rule: 'Flagging an asset for review.',
        importLine: lib('GlassAssetFlag'),
        exports: ['GlassAssetFlag'],
        material: 'glass',
      },
    ],
  },
  NEW_GAME_COLLECTION,
  EDITOR_COLLECTION,
];
