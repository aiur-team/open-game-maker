import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { Link, useLocation } from 'react-router';

import type { CreatorCommand, QuestionSession } from '@ogm/contracts/browser';

import { GlassButton, GlassMenuItem, GlassOrb, GlassRow } from '../../components/glass';
import { Icon } from '../../components/Icon';
import {
  editorResourcesLocation,
  resourcesOrigin,
  SETTINGS_RESOURCES_PATH,
} from '../../routes/settings/resources-location';
import { useEnergy } from '../energy/api';
import type { WorkerBuild } from '../worker-builds/BuildTracker';
import type { ReviewCommand, ReviewTarget } from '../worker-builds/review-command';
import { ReviewInbox } from '../worker-builds/ReviewInbox';
import type { WorkerReview } from '../worker-builds/useWorkerReviews';
import { GameTool, GameToolTiles, toolLabel, type ToolGame, type ToolName } from './family/GameTools';
import { MenuPanel, MenuShade } from './family/MenuPanel';
import { Switch } from './family/SettingsPages';
import { SoundBlock } from './family/Sound';
import { decisionSub, type ReviewCard } from './model';
import './game-menu.css';

/** Links take the library's look: a full-width button, or a list row. */
const BUTTON_LINK = 'ogm-glass-button ogm-tone-glass ogm-size-md ogm-block';
const ROW_LINK = 'ogm-glass-row ogm-glass-menu-item';

export type EditMenuAction = {
  id: string;
  label: string;
  icon: string;
  disabled?: boolean;
  checked?: boolean;
  onSelect(): void;
};

type EditMenuProps = {
  open: boolean;
  suspended?: boolean;
  onClose(): void;
  cards: readonly ReviewCard[];
  reviewsEntry?: ReactElement;
  sessions: readonly QuestionSession[];
  /** This game's open decisions that are not review requests; each opens the decision deck. */
  decisions: readonly CreatorCommand[];
  /** What the review inbox needs beyond the opened card. */
  inbox: {
    workers: WorkerBuild[];
    reviews: readonly WorkerReview[];
    commands: readonly ReviewCommand[];
    readOnlyReviewGames?: readonly string[];
    targets: readonly ReviewTarget[];
    error: boolean;
    incomplete: boolean;
  };
  creatorId?: string;
  gamePath?: string;
  resourceGameId?: string;
  title?: string;
  onBug?(): void;
  onActivity?(): void;
  /** The game's list entry, for the tool tiles. */
  game?: ToolGame;
  sound?: { volume: number; muted: boolean; onVolume(volume: number): void; onMute(muted: boolean): void };
  utility?: ReactElement;
  sheet?: ReactElement | null;
  admin: boolean;
  canCreate?: boolean;
  signedIn: boolean;
  signingOut: boolean;
  actions: readonly EditMenuAction[];
  onQuestions(session: QuestionSession): void;
  onDecision(command: CreatorCommand): void;
  /** Opens the owner's thread with the Executor; absent when the creator has none. */
  onAsk?: () => void;
  onSignOut(): void;
};

/**
 * The editor's menu (ticket 2155): the play menu's glass panel with the game's tools. Reviews that wait on the creator
 * sit above the tiles, each tool opens in place, and More keeps the rest. It stays mounted while closed so the editor's
 * tools and a game extra's pending work keep their place.
 */
export function EditMenu({
  open,
  suspended = false,
  onClose,
  cards,
  reviewsEntry,
  sessions,
  decisions,
  inbox,
  creatorId,
  gamePath,
  resourceGameId,
  title = 'Menu',
  onBug,
  onActivity,
  game,
  sound,
  utility,
  sheet,
  admin,
  canCreate = true,
  signedIn,
  signingOut,
  actions,
  onQuestions,
  onDecision,
  onAsk,
  onSignOut,
}: EditMenuProps) {
  const first = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const shade = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<'more' | ToolName>();
  const [soundOpen, setSoundOpen] = useState(false);
  const [review, setReview] = useState<ReviewCard>();
  const reviewCount = cards.length + decisions.length + sessions.length;
  const ask = actions.find((action) => action.id === 'ask-change');
  const play = actions.find((action) => action.id === 'play');
  const games = actions.find((action) => action.id === 'games');
  const switches = actions.filter((action) => action.checked !== undefined);
  const extraActions = actions.filter(
    (action) => action.checked === undefined && !['play', 'games', 'ask-change'].includes(action.id),
  );
  const gameId = gamePath ? decodeURIComponent(gamePath.slice(3)) : undefined;
  const toolGame = gameId && canCreate ? (game ?? { id: gameId, ownerId: '' }) : undefined;
  const tools: ToolName[] = [
    'activity',
    'versions',
    'variants',
    ...(toolGame?.canManageAccess ? (['access'] as const) : []),
    ...(switches.length ? (['settings'] as const) : []),
  ];

  useEffect(() => {
    if (open) {
      // A hidden page drops focus to the document, where Escape would close the whole menu.
      (view ? back : first).current?.focus();
      return;
    }
    // Whatever closes the menu (a room's resume included) takes its review and tool layers with it.
    setView(undefined);
    setSoundOpen(false);
    setReview(undefined);
  }, [open, view]);

  const escape = (event: KeyboardEvent<HTMLDivElement>) => {
    // A dialog portalled out of the menu handles its own keys.
    if (!event.currentTarget.contains(event.target as Node)) return;
    if (event.key === 'Escape' && view && !sheet) {
      // Back one level; otherwise the studio menu's own Escape closes it.
      event.preventDefault();
      setView(undefined);
    }
  };

  useEffect(() => {
    const container = shade.current;
    if (!container || !open || suspended) return;
    // The editor portals come from a different React tree, so handle their Tab presses in the DOM.
    const trapTab = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Tab' || event.defaultPrevented) return;
      const scope = container.querySelector(':scope > [data-editor-asset-overlay]') ?? container;
      const elements = [
        ...scope.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ].filter((element) => !element.closest('[hidden], [inert]') && element.getClientRects().length > 0);
      const first = elements[0];
      const last = elements.at(-1);
      if (!first || !last) return;
      const active = document.activeElement;
      if (!scope.contains(active) || (event.shiftKey ? active === first : active === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    container.addEventListener('keydown', trapTab);
    return () => container.removeEventListener('keydown', trapTab);
  }, [open, suspended]);

  const leave = () => {
    onClose();
    games?.onSelect();
  };

  return (
    <MenuShade
      id="studio-menu-panel"
      label="Menu"
      ref={shade}
      className="mf mf-shade game-menu-shade"
      data-gm-overlay-allowed
      data-editor-asset-overlay-host
      hidden={!open || suspended}
      onKeyDown={escape}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <MenuPanel
        label="Menu"
        title={view ? (view === 'more' ? 'More' : toolLabel(view)) : title}
        onBack={view && !sheet ? () => setView(undefined) : undefined}
        bare={Boolean(sheet)}
        wide
        modal={false}
        backRef={back}
      >
        {sheet ? <div className="mf-body">{sheet}</div> : null}
        <div className="mf-root" hidden={Boolean(sheet || view)}>
          <GlassOrb ref={first} size="sm" className="mf-close" aria-label="Close menu" onClick={onClose}>
            <Icon name="close" />
          </GlassOrb>
          {play ? (
            <GlassButton
              tone="go"
              size="lg"
              block
              disabled={play.disabled}
              onClick={() => {
                onClose();
                play.onSelect();
              }}
            >
              <Icon name="play" />
              Play
            </GlassButton>
          ) : null}
          <div className="mf-pair">
            {games ? (
              <GlassButton block aria-label="Leave game" disabled={games.disabled} onClick={leave}>
                <Icon name="signOut" />
              </GlassButton>
            ) : (
              <Link className={BUTTON_LINK} to="/all" onClick={onClose}>
                <Icon name="games" />
                Games
              </Link>
            )}
          </div>
          {reviewsEntry ??
            (reviewCount > 0 ? (
              <section className="game-menu-sec" aria-label="Review">
                <h3 className="game-menu-sh">
                  Needs you<span className="game-menu-cnt">{reviewCount}</span>
                </h3>
                {cards.map((card) => (
                  <GlassMenuItem key={card.key} className="game-menu-rev" onClick={() => setReview(card)}>
                    {card.image ? <img src={card.image} alt="" /> : <span className="game-menu-rev-blank" />}
                    <span className="game-menu-rev-text">
                      <span className="game-menu-rev-title">{card.title}</span>
                      <span className="game-menu-rev-sub">{card.sub}</span>
                    </span>
                    <span className="game-menu-rev-go ogm-glass-button ogm-tone-warn ogm-size-sm">Review</span>
                  </GlassMenuItem>
                ))}
                {decisions.map((command) => (
                  <GlassMenuItem
                    key={`decision:${command.decision_id}`}
                    className="game-menu-rev"
                    onClick={() => onDecision(command)}
                  >
                    <span className="game-menu-rev-blank">
                      <Icon name="chat" />
                    </span>
                    <span className="game-menu-rev-text">
                      <span className="game-menu-rev-title">{command.summary || command.title}</span>
                      <span className="game-menu-rev-sub">{decisionSub(command)}</span>
                    </span>
                    <span className="game-menu-rev-go ogm-glass-button ogm-tone-warn ogm-size-sm">Review</span>
                  </GlassMenuItem>
                ))}
                {sessions.map((session) => (
                  <GlassMenuItem
                    key={`questions:${session.game_id}`}
                    className="game-menu-rev"
                    aria-label={`Quick voice chat, ${session.count} questions`}
                    onClick={() => onQuestions(session)}
                  >
                    <span className="game-menu-rev-blank">
                      <Icon name="mic" />
                    </span>
                    <span className="game-menu-rev-text">
                      <span className="game-menu-rev-title">Quick voice chat</span>
                      <span className="game-menu-rev-sub">{session.count}</span>
                    </span>
                    <span className="game-menu-rev-go ogm-glass-button ogm-tone-warn ogm-size-sm">
                      <Icon name="mic" />
                    </span>
                  </GlassMenuItem>
                ))}
              </section>
            ) : null)}
          {open && toolGame ? <GameToolTiles game={toolGame} tools={tools} onOpen={setView} /> : null}
          <div className="mf-quiet">
            {sound ? (
              <GlassOrb aria-label="Sound" aria-expanded={soundOpen} onClick={() => setSoundOpen((value) => !value)}>
                <Icon name={sound.muted ? 'volumeOff' : 'volume'} />
              </GlassOrb>
            ) : null}
            {ask ? (
              <GlassOrb
                aria-label={ask.label}
                disabled={ask.disabled}
                onClick={() => {
                  onClose();
                  ask.onSelect();
                }}
              >
                <Icon name="chat" />
              </GlassOrb>
            ) : null}
            {onBug ? (
              <GlassOrb aria-label="Report a bug" onClick={onBug}>
                <Icon name="bug" />
              </GlassOrb>
            ) : null}
            <GlassOrb aria-label="More" onClick={() => setView('more')}>
              <Icon name="more" />
            </GlassOrb>
          </div>
          {sound ? (
            <SoundBlock
              open={soundOpen}
              sliders={[{ label: 'Volume', icon: 'volume', value: sound.volume, onChange: sound.onVolume }]}
              muted={sound.muted}
              onMute={sound.onMute}
            />
          ) : null}
        </div>
        {view && view !== 'more' && toolGame && !sheet ? (
          <GameTool
            tool={view}
            game={toolGame}
            onNavigate={onClose}
            settings={
              <div className="mf-rows">
                {switches.map((action) => (
                  <GlassRow key={action.id}>
                    <span>{action.label}</span>
                    <Switch
                      label={action.label}
                      checked={Boolean(action.checked)}
                      disabled={action.disabled}
                      onChange={() => action.onSelect()}
                    />
                  </GlassRow>
                ))}
              </div>
            }
          />
        ) : null}
        {view === 'activity' && onActivity && !sheet ? (
          <GlassButton block onClick={onActivity}>
            Build history
          </GlassButton>
        ) : null}
        <div className="mf-more" hidden={view !== 'more' || Boolean(sheet)}>
          <div className="mf-rows">
            {onActivity && !toolGame ? (
              <GlassMenuItem onClick={onActivity}>
                <Icon name="activity" />
                Activity
              </GlassMenuItem>
            ) : null}
            {extraActions.map((action) => (
              <GlassMenuItem
                key={action.id}
                disabled={action.disabled}
                onClick={() => {
                  onClose();
                  action.onSelect();
                }}
              >
                <Icon name={action.icon} />
                {action.label}
              </GlassMenuItem>
            ))}
            {onAsk ? (
              <GlassMenuItem
                onClick={() => {
                  onClose();
                  onAsk();
                }}
              >
                <Icon name="speak" />
                Ask
              </GlassMenuItem>
            ) : null}
            <Link className={ROW_LINK} to="/settings" onClick={onClose}>
              <Icon name="settings" />
              Settings
            </Link>
            {admin ? (
              <Link className={ROW_LINK} to="/admin" onClick={onClose}>
                <Icon name="admin" />
                Admin
              </Link>
            ) : null}
            {signedIn && open ? <EnergySection gameId={resourceGameId} onClose={onClose} /> : null}
            {signedIn ? (
              <GlassMenuItem disabled={signingOut} onClick={onSignOut}>
                <Icon name="signOut" />
                Sign out
              </GlassMenuItem>
            ) : null}
          </div>
          {utility}
          {/* The editor's tools render here (EditorChrome looks the slot up when it mounts). */}
          <div id="studio-editor-tools" className="studio-editor-tools" />
        </div>
      </MenuPanel>
      {review ? (
        <ReviewInbox
          creatorId={creatorId}
          workers={inbox.workers}
          reviews={inbox.reviews}
          commands={inbox.commands}
          readOnlyReviewGames={inbox.readOnlyReviewGames}
          initialReview={'review' in review ? review.review : undefined}
          initialCommand={'command' in review ? review.command : undefined}
          initialTarget={'target' in review ? review.target : undefined}
          targets={'target' in review ? [review.target] : []}
          error={inbox.error}
          incomplete={inbox.incomplete}
          onClose={() => setReview(undefined)}
        />
      ) : null}
    </MenuShade>
  );
}

// Resource readings use the same data as the resource screen.
function EnergySection({ gameId, onClose }: { gameId?: string; onClose(): void }) {
  const location = useLocation();
  const energy = useEnergy();
  const sources = energy.data?.sources ?? [];
  const remaining = (match: (id: string) => boolean) => {
    const values = sources
      .filter((source) => match(source.id) && !source.stale && source.usedPercent !== null)
      .map((source) => source.usedPercent as number);
    return values.length ? `${Math.round(Math.max(0, Math.min(100, 100 - Math.max(...values))))}%` : '–';
  };
  const minerals = remaining((id) => /^(claude|codex):/.test(id));
  const gas = remaining((id) => id === 'fal');
  return (
    <Link
      to={gameId ? editorResourcesLocation(gameId, location.search).page : SETTINGS_RESOURCES_PATH}
      state={gameId ? resourcesOrigin(location, 'menu') : undefined}
      className={ROW_LINK}
      aria-label={`Minerals ${minerals}, Gas ${gas}`}
      onClick={onClose}
    >
      <img src="/resources/minerals.svg" alt="" width="20" height="20" />
      <span>{minerals}</span>
      <img src="/resources/gas.svg" alt="" width="20" height="20" />
      <span>{gas}</span>
    </Link>
  );
}
