// Every icon in the real circle buttons, with the app's own styles; e2e/icon-centring.test.ts screenshots and measures it.
import { defineComposer } from '@aiur/conversation';

import { TOUCH_ICON_SVG } from '@ogm/contracts/touch-icons';
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

import { TouchOverlay } from '../../../../packages/host/src/overlay';
import '../../src/tokens.css';
import '../../src/app/chrome.css';
import '../../src/features/game-menu/game-menu.css';
import '../../src/features/build-chat/conversation-modal.css';
import '../../src/routes/games/games-list.css';
import '../../src/routes/games/game-access.css';
import '../../src/routes/new/new.css';
import '../../src/routes/review/review-screen.css';
import '../../src/routes/title/title.css';
import '../../src/app/reviews.css';
import '../../src/features/bug-report/bug.css';
import '../../src/features/commands-inbox/commands-inbox.css';
import '../../src/features/commands-inbox/review-deck.css';
import '../../src/features/commands-inbox/review-glass.css';
import '../../src/features/worker-builds/review-inbox.css';
import '../../src/routes/catalogue/catalogue-screen.css';
import '../../src/features/game-menu/family/menu-family.css';
import { Icon } from '../../src/components/Icon';
import { GlassOrb, GlassPlayButton } from '../../src/components/glass';
import { CatalogueIcon, catalogueIconNames } from '../../src/components/glass/CatalogueIcon';
import { GlassEditorPickIcon } from '../../src/components/glass/GlassEditorPickIcon';
import { PreviewIcon } from '../../src/components/glass/catalogue/PreviewIcon';
import { ICONS } from '../../src/icons';
import { CogGlyph } from '../../src/routes/games/CogGlyph';
import kit from '../../src/routes/glass-kit.module.css';

const preview: Record<Parameters<typeof PreviewIcon>[0]['name'], true> = {
  'zoom-in': true,
  'zoom-out': true,
  loop: true,
  turn: true,
  play: true,
  pause: true,
  swap: true,
};
const devPanel: Record<Parameters<typeof GlassEditorPickIcon>[0]['id'], true> = {
  map: true,
  arena: true,
  visuals: true,
  characters: true,
  tuning: true,
  audio: true,
  chat: true,
};

function Orb({ probe, children }: { probe: string; children: ReactNode }) {
  return (
    <div className="cell">
      <GlassOrb aria-label={probe} data-probe={probe}>
        {children}
      </GlassOrb>
    </div>
  );
}

/* The circles and icon-only buttons that are not GlassOrb, each inside the ancestor its stylesheet needs. */
const circles: [string, string][] = [
  ['menu-circle', ''],
  ['ogm-glass-orb ogm-size-md studio-menu-button', ''],
  ['mf-orb mf-glass', 'mf'],
  ['mf-orb is-sm mf-glass', 'mf'],
  [`${kit.orb} ${kit.sm} game-access-back`, ''],
  ['new-style-icon-button', ''],
  ['new-style-icon-button new-style-style-button', ''],
  ['new-mini', ''],
  ['job-conversation-close', ''],
  ['review-screen-close', 'review-screen'],
  ['review-screen-step', 'review-screen'],
  ['review-screen-voice', 'review-screen'],
  ['review-deck-thumb', 'review-screen'],
  ['review-deck-undo', 'review-screen'],
  ['review-deck-thumb', 'build-review-dialog'],
  ['review-deck-undo', 'build-review-dialog'],
  ['commands-inbox-open', ''],
];

/* Icon-only buttons whose drawing is its own SVG component. */
const drawn: [string, string, ReactNode][] = [
  ['new-audio-play', '', <Icon name="soundOn" className="new-option-icon" />],
];

function Page() {
  return (
    <>
      {Object.keys(ICONS).map((name) => (
        <Orb key={name} probe={`app ${name}`}>
          <Icon name={name} />
        </Orb>
      ))}
      {catalogueIconNames.map((name) => (
        <Orb key={name} probe={`catalogue ${name}`}>
          <CatalogueIcon name={name} />
        </Orb>
      ))}
      {(Object.keys(preview) as (keyof typeof preview)[]).map((name) => (
        <Orb key={name} probe={`preview ${name}`}>
          <PreviewIcon name={name} />
        </Orb>
      ))}
      {(Object.keys(devPanel) as (keyof typeof devPanel)[]).map((id) => (
        <Orb key={id} probe={`dev panel ${id}`}>
          <GlassEditorPickIcon id={id} />
        </Orb>
      ))}
      {Object.entries(TOUCH_ICON_SVG).map(([name, svg]) => (
        <Orb key={name} probe={`touch ${name}`}>
          <span className="icon" dangerouslySetInnerHTML={{ __html: svg }} />
        </Orb>
      ))}
      <Orb probe="cog">
        <CogGlyph />
      </Orb>
      {circles.flatMap(([className, ancestor]) =>
        ['close', 'play', 'thumbsUp', 'rollback'].map((name) => (
          <div className={`cell ${ancestor}`} key={`${className} ${name}`}>
            <button
              type="button"
              className={className}
              aria-label={name}
              data-probe={`${ancestor} ${className} ${name}`}
            >
              <Icon name={name} />
            </button>
          </div>
        )),
      )}
      {/* The verdict row inside the review screen's own structure, whose rules reach its buttons. Its padded body is
          taller than a plain cell, so the cell is tall: a button hanging out of its cell is measured with its
          neighbour's drawing (#3049: four more catalogue icons put the cast button's sparkle under the thumb). */}
      {['review-deck-undo', 'review-deck-thumb'].map((className) => (
        <div className="cell tall review-screen" key={className}>
          <div className="review-screen-body">
            <div className="review-deck">
              <div className="review-deck-actions">
                <button type="button" className={className} aria-label={className} data-probe={`verdict ${className}`}>
                  <Icon name="thumbsUp" />
                </button>
              </div>
            </div>
          </div>
        </div>
      ))}
      {drawn.map(([className, ancestor, icon]) => (
        <div className={`cell ${ancestor}`} key={className}>
          <button type="button" className={className} aria-label={className} data-probe={className}>
            {icon}
          </button>
        </div>
      ))}
      <div className="cell">
        <GlassPlayButton size="fab" data-probe="slice play" />
      </div>
      <div className="cell">
        <Icon name="volume" className="title-sound-orb" />
      </div>
    </>
  );
}

const root = document.getElementById('root')!;
flushSync(() => createRoot(root).render(<Page />));
root.querySelector('.title-sound-orb')!.setAttribute('data-probe', 'title sound');

/* The host's on-screen controls: one overlay per touch icon, then the direction pad. */
function overlay(probe: string, inputs: ConstructorParameters<typeof TouchOverlay>[0]['inputs']) {
  const layer = document.body.appendChild(document.createElement('div'));
  layer.className = 'cell host';
  new TouchOverlay({ layer, inputs, touch: 'virtual-stick', playerIndex: 0, onFrame() {}, coarsePointer: () => true });
  for (const button of layer.querySelectorAll<HTMLElement>('button'))
    button.dataset.probe = `${probe} ${button.dataset.direction ?? ''}`;
}
for (const icon of Object.keys(TOUCH_ICON_SVG) as (keyof typeof TOUCH_ICON_SVG)[])
  overlay(`host ${icon}`, { actions: { a: 'button' }, icons: { a: icon } });
overlay('host dpad', {
  actions: { move: 'stick' },
  controls: { gameplay: { layout: 'dpad', stick: 'move', buttons: [] } },
});

defineComposer();
const composer = document.body.appendChild(document.createElement('aiur-composer'));
for (const button of composer.shadowRoot!.querySelectorAll<HTMLButtonElement>('.row > button')) {
  button.hidden = false;
  button.dataset.probe = `composer ${button.className}`;
}
composer.shadowRoot!.appendChild(document.createElement('style')).textContent =
  'button, button:disabled { background: #fff !important; color: #000 !important; opacity: 1 !important; }';
