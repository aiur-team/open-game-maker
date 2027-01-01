import { useState } from 'react';

import {
  GlassButton,
  GlassChatStep,
  GlassDevAction,
  GlassDevControl,
  GlassDevControlGroup,
  GlassDevPanel,
  GlassDevSwatches,
  GlassEditorPick,
  GlassEditorPicks,
  GlassEmptyState,
  GlassFontPreview,
  GlassFontStyles,
  GlassLogoOption,
  GlassSegmented,
  GlassSlider,
  GlassPickCapacity,
  GlassStepDots,
  GlassSwitch,
  GlassUserList,
  GlassUserRow,
  GlassTimelineSpan,
  GlassWorkCard,
  GlassStatus,
} from '../../../components/glass';
import { CurveDemo } from './curve-demo';
import { ImageWorkingDemo, LogoPreviewsDemo } from './logo-demos';
import type { Collection, Entry } from './catalogue';

const sampleAssets = {
  demons: '/proto/art/battle.png',
  village: '/proto/art/goblin-placed.webp',
  cover: '/proto/art/goblin-play.webp',
};

// The canvas kit uses these faces to show how the same title looks in different fonts.
export const FONT_SPECIMEN_STYLESHEET =
  'https://fonts.googleapis.com/css2?family=Alegreya:wght@500&family=Cinzel:wght@600&family=Pirata+One&display=swap';

const title = 'Dusk Helm';
const titleFont = { fontFamily: 'Cinzel, serif', fontWeight: 600 };
export function BoardPageDemo() {
  const [value, setValue] = useState('0');
  return (
    <GlassSegmented
      appearance="dots"
      label="Board columns"
      value={value}
      onValueChange={setValue}
      options={[
        { value: '0', ariaLabel: 'Backlog and Todo', label: null },
        { value: '1', ariaLabel: 'In progress and In review', label: null },
        { value: '2', ariaLabel: 'Done', label: null },
      ]}
    />
  );
}

function entry(
  id: string,
  exports: [string, ...string[]],
  rule: string,
  material: Entry['material'],
  demo: NonNullable<Entry['demo']>,
  status: Entry['status'] = 'use',
): Entry {
  return {
    id,
    name: exports.join(' + '),
    status,
    rule,
    material,
    exports,
    importLine: `import { ${exports.join(', ')} } from '../components/glass';`,
    demo,
  };
}

export const USER_LIST_ENTRY = entry(
  'glass-user-list',
  ['GlassUserList', 'GlassUserRow', 'GlassUserChevron', 'userInitial'],
  'Users, members and invitations use divided glass lists with role-coloured avatars. material="canvas" is the plain hairline card, for a page whose board has no glass rim. arrow={false} leaves out the arrow where the board has none.',
  'glass',
  () => (
    <GlassUserList label="Example user list" material="canvas">
      <GlassUserRow name="Ari" role="owner" detail="Owner" />
      <GlassUserRow name="Kit" role="admin" detail="Admin" />
      <GlassUserRow name="Kim" role="maker" detail="Maker" />
      <GlassUserRow name="Remy" role="player" detail="Player" />
      <GlassUserRow name="new@example.test" role="invited" detail="Invited · Maker" />
    </GlassUserList>
  ),
  'preferred',
);

function FontStylesDemo() {
  const [bold, setBold] = useState(false);
  const [italic, setItalic] = useState(true);
  return (
    <GlassFontStyles
      label="Game text"
      bold={{ pressed: bold, onClick: () => setBold(!bold) }}
      italic={{ pressed: italic, onClick: () => setItalic(!italic) }}
    />
  );
}

function EmptyDemo() {
  const [started, setStarted] = useState(false);
  return started ? (
    <GlassChatStep state="working">Opening chat</GlassChatStep>
  ) : (
    <GlassEmptyState
      message="Nothing in progress"
      action={
        <GlassButton tone="go" onClick={() => setStarted(true)}>
          Ask for a change
        </GlassButton>
      }
    />
  );
}

const finishes = [
  { value: 'off', label: 'Off' },
  { value: 'soft', label: 'Soft' },
  { value: 'crisp', label: 'Crisp' },
];
const tints = [
  { value: 'none', label: 'None', color: 'var(--ogm-ink-ink)' },
  { value: 'warm', label: 'Warm', color: 'var(--ogm-component-dev-tint-warm)' },
  { value: 'cool', label: 'Cool', color: 'var(--ogm-component-dev-tint-cool)' },
  { value: 'custom', label: 'Custom colour', spectrum: true as const },
];

const panelActions = [
  { label: 'Spawn', icon: <path d="M12 5v14M5 12h14" /> },
  { label: 'Clear', tone: 'danger' as const, icon: <path d="M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /> },
  { label: 'Reset', icon: <path d="M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3" /> },
  {
    label: 'Teleport',
    icon: (
      <>
        <path d="M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z" />
        <circle cx="12" cy="9" r="2.5" />
      </>
    ),
  },
];

function DamageControl() {
  const [damage, setDamage] = useState(1.4);
  return (
    <GlassDevControl label="Damage" changed={damage !== 1}>
      <GlassSlider
        aria-label="Damage"
        min={0}
        max={2.5}
        step={0.1}
        value={damage}
        onChange={(event) => setDamage(event.currentTarget.valueAsNumber)}
        displayValue={`${damage.toFixed(1)}×`}
        changed={damage !== 1}
        reset={{ label: 'Reset damage', onReset: () => setDamage(1) }}
      />
    </GlassDevControl>
  );
}

export const SLIDER_ENTRY = entry(
  'glass-slider',
  ['GlassSlider'],
  'A range input with an optional value and reset action for changed settings. material="canvas" is the thin track and flat knob of the Settings text size; give it a 12 px gap on both sides.',
  'flat',
  () => <DamageControl />,
  'preferred',
);

function DevControlsDemo() {
  const [knockback, setKnockback] = useState(1);
  const [enemyAi, setEnemyAi] = useState(true);
  const [finish, setFinish] = useState('crisp');
  const [tint, setTint] = useState('none');
  const [mix, setMix] = useState(30);
  const [action, setAction] = useState('');
  return (
    <div className="ui-demo-stack ui-demo-dev-controls">
      <GlassDevControl label="Knockback" note="Next floor">
        <GlassSlider
          aria-label="Knockback"
          min={0}
          max={2.5}
          step={0.1}
          value={knockback}
          displayValue={knockback.toFixed(1)}
          onChange={(event) => setKnockback(event.currentTarget.valueAsNumber)}
        />
      </GlassDevControl>
      <DamageControl />
      <GlassDevControl label="Enemy AI">
        <GlassSwitch aria-label="Enemy AI" checked={enemyAi} onCheckedChange={setEnemyAi} />
      </GlassDevControl>
      <GlassDevControl label="Pixel finish" changed={finish !== 'soft'}>
        <GlassSegmented label="Pixel finish" value={finish} options={finishes} onValueChange={setFinish} />
      </GlassDevControl>
      <GlassDevControl label="Tint">
        <GlassDevSwatches label="Tint" options={tints} value={tint} onValueChange={setTint} />
      </GlassDevControl>
      <GlassDevControl label="2D / 3D mix">
        <GlassSlider
          aria-label="2D / 3D mix"
          value={mix}
          displayValue={`${mix}%`}
          onChange={(event) => setMix(event.currentTarget.valueAsNumber)}
        />
      </GlassDevControl>
      <div className="ui-demo-row ui-demo-dev-actions">
        {panelActions.map(({ label, icon, tone }) => (
          <GlassDevAction
            key={label}
            tone={tone}
            icon={
              <svg
                viewBox="0 0 24 24"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                {icon}
              </svg>
            }
            onClick={() => setAction(label)}
          >
            {label}
          </GlassDevAction>
        ))}
      </div>
      {action && <output>{action}</output>}
    </div>
  );
}

function DevActionsDemo() {
  const [dropSpeed, setDropSpeed] = useState(1.2);
  const [chainPower, setChainPower] = useState(1.5);
  const [columns, setColumns] = useState('6');
  const [countering, setCountering] = useState(true);
  const [defaults, setDefaults] = useState({ dropSpeed: 1, chainPower: 1, columns: '6', countering: true });
  const dropChanged = dropSpeed !== defaults.dropSpeed;
  const chainChanged = chainPower !== defaults.chainPower;
  const columnsChanged = columns !== defaults.columns;
  const counteringChanged = countering !== defaults.countering;
  const changed = [dropChanged, chainChanged, columnsChanged, counteringChanged].filter(Boolean).length;
  return (
    <div className="ui-demo-stack">
      <GlassDevPanel
        title="Tuning"
        className="ui-demo-dev-panel"
        changed={changed}
        onRevert={() => {
          setDropSpeed(defaults.dropSpeed);
          setChainPower(defaults.chainPower);
          setColumns(defaults.columns);
          setCountering(defaults.countering);
        }}
        onSave={() => setDefaults({ dropSpeed, chainPower, columns, countering })}
        saveDisabled={changed === 0}
      >
        <GlassDevControlGroup label="Board">
          <GlassDevControl label="Drop speed" changed={dropChanged}>
            <GlassSlider
              aria-label="Drop speed"
              min={0}
              max={2}
              step={0.1}
              value={dropSpeed}
              displayValue={dropSpeed.toFixed(1)}
              changed={dropChanged}
              onChange={(event) => setDropSpeed(event.currentTarget.valueAsNumber)}
            />
          </GlassDevControl>
          <GlassDevControl label="Columns" changed={columnsChanged}>
            <GlassSegmented
              label="Columns"
              value={columns}
              options={['6', '7', '8'].map((value) => ({ label: value, value }))}
              onValueChange={setColumns}
            />
          </GlassDevControl>
        </GlassDevControlGroup>
        <GlassDevControlGroup label="Garbage">
          <GlassDevControl label="Chain power" changed={chainChanged}>
            <GlassSlider
              aria-label="Chain power"
              min={0.1}
              max={2.1}
              step={0.1}
              value={chainPower}
              displayValue={chainPower.toFixed(1)}
              changed={chainChanged}
              onChange={(event) => setChainPower(event.currentTarget.valueAsNumber)}
            />
          </GlassDevControl>
          <GlassDevControl label="Countering" changed={counteringChanged}>
            <GlassSwitch aria-label="Countering" checked={countering} onCheckedChange={setCountering} />
          </GlassDevControl>
        </GlassDevControlGroup>
      </GlassDevPanel>
    </div>
  );
}

const picks = ['map', 'arena', 'ui', 'visuals', 'characters', 'tuning', 'audio', 'chat', 'settings'] as const;

function PicksDemo() {
  const [pick, setPick] = useState<(typeof picks)[number]>('map');
  return (
    <GlassEditorPicks label="Editor picks" className="ui-demo-picks">
      {picks.map((id) => (
        <GlassEditorPick key={id} id={id} selected={id === pick} onClick={() => setPick(id)} />
      ))}
    </GlassEditorPicks>
  );
}

export const NEW_GAME_COLLECTION: Collection = {
  id: 'new-game',
  title: 'New Game',
  rule: 'Choices, progress and previews for the New Game setup.',
  entries: [
    entry(
      'glass-step-dots',
      ['GlassStepDots'],
      'Show the current and completed steps in a sequence.',
      'flat',
      () => <GlassStepDots step={6} total={11} />,
      'preferred',
    ),
    entry('glass-pick-capacity', ['GlassPickCapacity'], 'Show how many choices the reader can pick.', 'flat', () => (
      <GlassPickCapacity count={2} capacity={3} />
    )),
    entry(
      'glass-font-preview',
      ['GlassFontPreview'],
      'Preview the title and game text together over cover art.',
      'flat',
      () => (
        <GlassFontPreview
          title={title}
          subtitle="A rogue-lite, fantasy, isometric game."
          image={sampleAssets.cover}
          titleStyle={{ ...titleFont, fontSize: 44 }}
          subtitleStyle={{ fontFamily: 'Alegreya, serif', fontWeight: 500, fontSize: 16 }}
        />
      ),
    ),
    entry('glass-font-styles', ['GlassFontStyles'], 'Toggle bold and italic for a font slot.', 'glass', () => (
      <FontStylesDemo />
    )),
    entry(
      'glass-logo-preview',
      ['GlassLogoPreview', 'GlassBackgroundPreview'],
      'Show the current logo on a transparency grid, or a background with the logo on top and an eye to hide it.',
      'flat',
      () => <LogoPreviewsDemo />,
    ),
    entry('glass-logo-option', ['GlassLogoOption'], 'Choose an image from a logo chat reply.', 'flat', () => (
      <GlassLogoOption label="Logo option 1" logo="/brand/logo.webp" selected onSelect={() => undefined} />
    )),
    entry(
      'glass-logo-loading',
      ['GlassLogoLoading', 'GlassWorkingLine'],
      "Hold an image's place while it generates; the working line is the agent's chat reply meanwhile.",
      'flat',
      () => <ImageWorkingDemo />,
    ),
  ],
};

export const EDITOR_COLLECTION: Collection = {
  id: 'editor',
  title: 'Editor panels',
  rule: 'Controls and actions for tuning a game live.',
  entries: [
    entry(
      'glass-dev-controls',
      ['GlassDevControl', 'GlassDevSwatches', 'GlassDevAction'],
      'Pair a labelled setting with an input and show changes from its default.',
      'glass',
      () => <DevControlsDemo />,
      'preferred',
    ),
    entry(
      'glass-dev-panel-actions',
      ['GlassDevPanel', 'GlassDevControlGroup', 'GlassDevPanelActions'],
      'Group live settings with Revert and Save as default actions.',
      'glass',
      () => <DevActionsDemo />,
    ),
    entry(
      'glass-curve',
      ['GlassCurve', 'curvePoint'],
      'One number for each level, lap or wave, in a GlassDevControl with `wide`. A tap picks a point, a drag up or down changes it.',
      'flat',
      () => <CurveDemo />,
    ),
    entry(
      'glass-editor-picks',
      ['GlassEditorPicks', 'GlassEditorPick'],
      'Offer the editor tools available for the game as icon-only picks.',
      'glass',
      () => <PicksDemo />,
    ),
  ],
};

export const WORK_CARD_ENTRY = entry(
  'glass-work-card',
  ['GlassWorkCard'],
  'Show a screenshot or a stable task gradient in a work card, timeline title or table preview.',
  'glass',
  () => (
    <div className="ui-demo-stack">
      <GlassWorkCard
        variant="activity"
        title="Combat feel pass"
        detail="Tuning hit-stop"
        image={sampleAssets.demons}
        progress={72}
      />
      <GlassWorkCard variant="timeline" title="Village lighting" image={sampleAssets.village} />
      <GlassWorkCard variant="board" title="Town hall" image={sampleAssets.village} progress={41} />
      <GlassWorkCard variant="board" title="Road lighting" fallbackKey="92" progress={41} />
      <GlassWorkCard variant="thumbnail" title="Road lighting" fallbackKey="92" />
      <GlassWorkCard variant="table-action" title="Road lighting" onSelect={() => {}} />
      <GlassWorkCard
        variant="build-order-wave"
        title="Forest pass"
        fallbackKey="41"
        detail="~4 h"
        critical
        progress={55}
        status={<GlassStatus tone="work">Working</GlassStatus>}
      />
      <GlassWorkCard variant="build-order-path" title="Forest pass" fallbackKey="41" compact onSelect={() => {}} />
    </div>
  ),
);

export const CHAT_STEP_ENTRY = entry(
  'glass-chat-step',
  ['GlassChatStep'],
  'Show a short step from an agent while it works. `live` animates the one step happening now (still under reduced motion); `onOpen` makes it open the work.',
  'flat',
  () => (
    <div className="ui-demo-chat">
      <GlassChatStep state="done">Read the lighting settings</GlassChatStep>
      <GlassChatStep state="working">Trying two warmer tints</GlassChatStep>
    </div>
  ),
);

export const EMPTY_STATE_ENTRY = entry(
  'glass-empty-state',
  ['GlassEmptyState'],
  'Show an empty view and its next action when available.',
  'glass',
  () => <EmptyDemo />,
);

export const TIMELINE_SPAN_ENTRY = entry(
  'timeline-span',
  ['GlassTimelineSpan'],
  'Show progress and dependency state within a scheduled interval.',
  'flat',
  () => (
    <>
      <GlassTimelineSpan start={14} width={62} progress={55} tone="work" />
      <GlassTimelineSpan start={46} width={42} blocked />
    </>
  ),
);
