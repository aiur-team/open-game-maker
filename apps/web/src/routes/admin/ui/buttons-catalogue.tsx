import { useState } from 'react';

import { Icon } from '../../../components/Icon';
import {
  CatalogueIcon,
  GlassBoardButton,
  GlassBoardDots,
  GlassBoardOption,
  GlassButton,
  GlassChoice,
  GlassOption,
  GlassOrb,
  GlassPictureChoice,
  GlassPlayButton,
  GlassStatus,
  LookTile,
} from '../../../components/glass';
import type { Collection } from './catalogue';
import { EDIT_PENCIL_ENTRY, HANDOFF_CARD_ENTRY, REQUEST_BUTTON_ENTRY, WAITING_DOT_ENTRY } from './edit-pencil-entry';
import { GLASS_EDGE_ENTRY } from './glass-edge-entry';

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

function OptionDemo() {
  const [picked, setPicked] = useState('rpg');
  return (
    <div className="ui-demo-row">
      {(['rpg', 'puzzle', 'racing'] as const).map((name) => (
        <GlassOption
          key={name}
          label={name === 'rpg' ? 'RPG' : name[0]!.toUpperCase() + name.slice(1)}
          icon={<Icon name={`ng-${name}`} />}
          selected={picked === name}
          accent="create"
          onClick={() => setPicked(name)}
        />
      ))}
      <GlassOption
        label="Solo"
        icon={<Icon name="ng-single" />}
        material="catalogue"
        accent="info"
        selected={picked === 'solo'}
        onClick={() => setPicked('solo')}
      />
      <div className="cat">
        <LookTile
          label="Other"
          art={<Icon name="ng-other" />}
          other
          selected={picked === 'other'}
          onClick={() => setPicked('other')}
        />
      </div>
    </div>
  );
}

function ChoiceDemo() {
  const [picked, setPicked] = useState('A');
  return (
    <div className="ui-demo-stack">
      {['A', 'B', 'C'].map((letter) => (
        <GlassChoice
          key={letter}
          aria-label={`Option ${letter}`}
          letter={letter}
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

export const BUTTONS_COLLECTION: Collection = {
  id: 'buttons',
  title: 'Buttons',
  rule: 'Use GlassButton for pills and GlassOrb for circles. Use GlassPlayButton to launch a game. Icon-only actions need an accessible label. Use one primary role colour and the light pill for the passkey option.',
  entries: [
    GLASS_EDGE_ENTRY,
    {
      id: 'glass-button',
      name: 'GlassButton',
      status: 'preferred',
      rule: 'A pill can show words or an icon with an accessible label. Use role colour for the illuminated main action and light for the passkey option. Set glow to false for a secondary coloured action. Use rim="tone" for the tone’s border and elevation, material="canvas" for the UX canvas’s plain .btn on a screen ported from a canvas board, labelStyle="display" with it for the canvas’s a.btn, edge="cut" with it for the canvas’s .gb edge, and labelStyle="body" for a body-text label. The compact-orb shape becomes round in short landscape. A toggle takes pressed (on is solid).',
      importLine: "import { GlassButton } from '../components/glass';",
      exports: ['GlassButton'],
      material: 'glass',
      demo: () => (
        <>
          <div className="ui-demo-row">
            <GlassButton>Edit</GlassButton>
            <GlassButton material="catalogue">Skip</GlassButton>
            <GlassButton material="canvas" size="sm">
              Decline
            </GlassButton>
            <GlassButton material="canvas" edge="cut" labelStyle="display" tone="info">
              Send invite
            </GlassButton>
            <GlassButton labelStyle="body">Mark opened</GlassButton>
            <GlassButton tone="create">Create</GlassButton>
            <GlassButton tone="danger">Delete</GlassButton>
          </div>
          <div className="ui-demo-row">
            <GlassButton size="sm">Small</GlassButton>
            <GlassButton size="lg">Large</GlassButton>
            <GlassButton size="lg" compactLandscape>
              Compact in landscape
            </GlassButton>
            <GlassButton size="sheet">Sheet</GlassButton>
            <GlassButton disabled>Disabled</GlassButton>
            <GlassButton tone="danger" retainDanger disabled>
              Disabled danger
            </GlassButton>
          </div>
          <div className="ui-demo-row">
            <GlassButton tone="glassy" accent="info">
              Glassy
            </GlassButton>
            <GlassButton tone="ghost" rim="tone">
              Ghost
            </GlassButton>
            <GlassButton tone="ghost" accent="danger">
              Remove
            </GlassButton>
            <GlassButton tone="light">Use a passkey</GlassButton>
            <GlassButton shape="card">Card</GlassButton>
            <GlassButton tone="info" shape="compact-orb" aria-label="Next">
              <Icon name="arrowRight" />
            </GlassButton>
            <ScreenshotButtonDemo />
          </div>
          <div className="ui-demo-row">
            <GlassButton tone="info">Send invite</GlassButton>
            <GlassButton tone="danger">Remove user</GlassButton>
          </div>
          <div className="ui-demo-row">
            <GlassButton size="sm" pressed>
              On
            </GlassButton>
            <GlassButton size="sm" pressed={false}>
              Off
            </GlassButton>
          </div>
        </>
      ),
    },
    {
      id: 'glass-play-button',
      name: 'GlassPlayButton',
      status: 'preferred',
      rule: 'Starts a game or playable build with a filled triangle. Pill or circle, it shows the triangle alone, never the word Play or Resume: the word is the accessible name (the label prop sets it). A wide fill pill takes the rest of its row. Use to or href for navigation.',
      importLine: "import { GlassPlayButton } from '../components/glass';",
      exports: ['GlassPlayButton', 'GlassPlayIcon'],
      material: 'glass',
      demo: () => (
        <div className="ui-demo-row">
          <GlassPlayButton />
          <GlassPlayButton size="lg" disabled />
          <GlassPlayButton wide />
          <GlassPlayButton wide tone="glass" label="Play this fork" />
        </div>
      ),
    },
    {
      id: 'glass-orb',
      name: 'GlassOrb',
      status: 'preferred',
      rule: 'Every icon-only circle (back, close, menu, mic). Give the centred icon an aria-label. Filled tones glow unless glow is false. Use material="solid" over scrolling content, overArtwork for glass game controls, material="canvas" for the UX canvas’s plain .orb on a screen ported from a canvas board, and quiet for a secondary action inside a row. A toggle takes pressed.',
      importLine: "import { GlassOrb } from '../components/glass';",
      exports: ['GlassOrb'],
      material: 'glass',
      demo: () => (
        <div className="ui-demo-row">
          <GlassOrb aria-label="Back" size="sm">
            <Icon name="arrowLeft" />
          </GlassOrb>
          <GlassOrb aria-label="Close" size="sm" material="canvas">
            <Icon name="canvasClose" size={18} />
          </GlassOrb>
          <GlassOrb aria-label="Approve" material="canvas" tone="go">
            <Icon name="canvasApprove" size={22} />
          </GlassOrb>
          <GlassOrb aria-label="Scroll to latest message" material="solid" size="sm">
            <CatalogueIcon name="chevronDown" size={22} />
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
          <GlassOrb aria-label="Invite user" size="sm" tone="create">
            <Icon name="plus" />
          </GlassOrb>
          <GlassOrb aria-label="Reviews" badge={3}>
            <Icon name="request" />
          </GlassOrb>
          <GlassOrb aria-label="Filters open" tone="info">
            <Icon name="search" />
          </GlassOrb>
          <GlassOrb aria-label="Lighting" pressed>
            <Icon name="sun" />
          </GlassOrb>
          <GlassOrb tone="quiet" aria-label="Dismiss">
            <Icon name="close" />
          </GlassOrb>
        </div>
      ),
    },
    EDIT_PENCIL_ENTRY,
    REQUEST_BUTTON_ENTRY,
    WAITING_DOT_ENTRY,
    HANDOFF_CARD_ENTRY,
    {
      id: 'glass-board-button',
      name: 'GlassBoardButton',
      status: 'use',
      rule: 'Only in a screen copied from its Claude Design board, inside its board scope (.ogm-board, or .cat on New Game): a plain button styled by the board classes it carries (orb sm, row, rs-more, gb round). Elsewhere use GlassOrb, GlassButton or GlassMenuItem.',
      importLine: "import { GlassBoardButton } from '../components/glass';",
      exports: ['GlassBoardButton'],
      material: 'glass',
      demo: () => (
        <div className="ogm-board ui-demo-row">
          <GlassBoardButton className="orb sm" aria-label="Back">
            <Icon name="arrowLeft" />
          </GlassBoardButton>
        </div>
      ),
    },
    {
      id: 'glass-board-dots',
      name: 'GlassBoardDots',
      status: 'use',
      rule: 'The New Game step shell copied from the Ng* boards: .dots, beside GlassBoardButton carrying gb, gb round (Back) or gb acc (Next), and the option tiles (.qt), inside a .cat scope.',
      importLine: "import { GlassBoardButton, GlassBoardDots, GlassBoardOption } from '../components/glass';",
      exports: ['GlassBoardDots', 'GlassBoardOption'],
      material: 'glass',
      demo: () => (
        <div className="ui-demo-row cat">
          <GlassBoardButton className="gb round" aria-label="Back">
            <CatalogueIcon name="back" size={20} />
          </GlassBoardButton>
          <GlassBoardDots step={3} total={11} />
          <GlassBoardButton className="gb">Skip</GlassBoardButton>
          <GlassBoardButton className="gb acc" aria-label="Next">
            <CatalogueIcon name="forward" size={24} />
          </GlassBoardButton>
          <GlassBoardOption label="Castle" icon="ng-castle" selected />
          <GlassBoardOption label="Forest" icon="ng-forest" />
        </div>
      ),
    },
    {
      id: 'glass-option',
      name: 'GlassOption',
      status: 'use',
      rule: 'A pick among a few named options with an icon. Use the device material for tall handheld choices and the picture material, with a detail, for one side of a merge; New Game Look art tiles use LookTile inside a .cat scope.',
      importLine: "import { GlassOption, LookTile } from '../components/glass';",
      exports: ['GlassOption', 'LookTile'],
      material: 'glass',
      demo: () => (
        <div className="ui-demo-stack">
          <OptionDemo />
          <div className="ui-demo-row">
            <GlassOption label="Steam Deck" icon={<Icon name="versus" />} accent="go" material="device" />
            <GlassOption
              label="Other handhelds"
              icon={<Icon name="versus" />}
              accent="go"
              material="device"
              aria-disabled="true"
              badge={<GlassStatus tone="wait">Soon</GlassStatus>}
            />
          </div>
          <div className="ui-demo-row">
            <GlassOption
              label="Gate"
              detail="Forest"
              icon={<img src="/proto/art/goblin-play.webp" alt="" />}
              accent="info"
              material="picture"
              selected
            />
            <GlassOption
              label="Clearing"
              detail="Main"
              icon={<img src="/proto/art/goblin-fight.webp" alt="" />}
              accent="info"
              material="picture"
            />
          </div>
        </div>
      ),
    },
    {
      id: 'glass-choice',
      name: 'GlassChoice',
      status: 'use',
      rule: 'A pick among pictures, lettered A/B/C (review and mock picks).',
      importLine: "import { GlassChoice } from '../components/glass';",
      exports: ['GlassChoice'],
      material: 'glass',
      demo: () => <ChoiceDemo />,
    },
    {
      id: 'glass-picture-choice',
      name: 'GlassPictureChoice',
      status: 'use',
      rule: 'A pick among options shown as a picture over its label (Command options); pressed when answered.',
      importLine: "import { GlassPictureChoice } from '../components/glass';",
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
      name: 'Raw button with screen CSS',
      status: 'deprecated',
      rule: 'Never style a raw button in a screen stylesheet; use GlassButton, GlassOrb or GlassMenuItem.',
      importLine: '–',
      exports: [],
      material: 'glass',
    },
  ],
};
