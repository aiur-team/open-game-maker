import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { Link } from 'react-router';

import type { CreatorCommand, MemberJob, QuestionSession } from '@ogm/contracts/browser';

import { GlassButton, GlassMenuItem, GlassOrb, GlassRow } from '../../components/glass';
import { Icon } from '../../components/Icon';
import type { WorkerBuild } from '../worker-builds/BuildTracker';
import type { ReviewCommand, ReviewTarget } from '../worker-builds/review-command';
import { ReadAloudToggle } from '../voice-preferences/ReadAloudToggle';
import { ReviewInbox } from '../worker-builds/ReviewInbox';
import type { WorkerReview } from '../worker-builds/useWorkerReviews';
import { EditMenuOrbs, EditMenuPlaces, EnergySection, ROW_LINK } from './EditMenuPlaces';
import { EditMenuWork } from './EditMenuWork';
import { GameTool, GameToolTiles, toolLabel, type ToolGame, type ToolName } from './family/GameTools';
import { MenuPanel } from './family/MenuPanel';
import { Switch } from './family/SettingsPages';
import { SoundBlock } from './family/Sound';
import { decisionSub, type ReviewCard } from './model';
import './game-menu.css';

/** Links take the library's full-width button look. */
const BUTTON_LINK = 'ogm-glass-button ogm-tone-glass ogm-size-md ogm-block';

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
  openActivity?: boolean;
  showAllActivity?: boolean;
  onClose(): void;
  editorLayout?: boolean;
  cards: readonly ReviewCard[];
  reviewsEntry?: ReactElement;
  sessions: readonly QuestionSession[];
  /** This game's open decisions that are not review requests; each opens the decision deck. */
  decisions: readonly CreatorCommand[];
  jobs?: readonly MemberJob[];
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
  title?: string;
  onBug?(): void;
  onActivity?(): void;
  /** The game's list entry, for the tool tiles. */
  game?: ToolGame & { coverUrl?: string | null };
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
  openActivity,
  showAllActivity,
  onClose,
  editorLayout = false,
  cards,
  reviewsEntry,
  sessions,
  decisions,
  jobs = [],
  inbox,
  creatorId,
  gamePath,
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
  const gameSettings = Boolean(toolGame && switches.length);
  const tools: ToolName[] = [
    'activity',
    'versions',
    'variants',
    ...(toolGame?.canManageAccess ? (['access'] as const) : []),
    ...(switches.length ? (['settings'] as const) : []),
  ];

  useEffect(() => {
    if (open && openActivity) setView('activity');
  }, [open, openActivity]);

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

  const trapFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    // A dialog portalled out of the menu handles its own keys.
    if (!event.currentTarget.contains(event.target as Node)) return;
    if (event.key === 'Escape' && view && !sheet) {
      // Back one level; otherwise the studio menu's own Escape closes it.
      event.preventDefault();
      setView(undefined);
      return;
    }
    if (event.key !== 'Tab') return;
    const elements = [
      ...event.currentTarget.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ].filter((element) => !element.closest('[hidden], [inert]') && element.getClientRects().length > 0);
    if (!elements.length) return;
    const start = elements[0]!;
    const end = elements[elements.length - 1]!;
    if (event.shiftKey && document.activeElement === start) {
      event.preventDefault();
      end.focus();
    } else if (!event.shiftKey && document.activeElement === end) {
      event.preventDefault();
      start.focus();
    }
  };

  const leave = () => {
    onClose();
    games?.onSelect();
  };

  return (
    <div
      className={`mf mf-shade game-menu-shade${editorLayout ? ' ogm-edit-menu-shade' : ''}`}
      data-gm-overlay-allowed
      hidden={!open}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <MenuPanel
        id="studio-menu-panel"
        label="Menu"
        title={view ? (view === 'more' ? 'More' : toolLabel(view)) : title}
        onBack={view && !sheet ? () => setView(undefined) : undefined}
        editorClose={editorLayout && !view && !sheet ? onClose : undefined}
        closeRef={first}
        editorLayout={editorLayout}
        className={editorLayout ? 'ogm-edit-menu-sheet' : undefined}
        bare={Boolean(sheet)}
        wide
        backRef={back}
        onKeyDown={trapFocus}
      >
        {sheet ? <div className="mf-body">{sheet}</div> : null}
        <div className={`mf-root${editorLayout ? ' ogm-edit-menu-root' : ''}`} hidden={Boolean(sheet || view)}>
          {editorLayout ? (
            <EditMenuOrbs
              onClose={onClose}
              play={play}
              ask={ask}
              onVersions={toolGame ? () => setView('versions') : undefined}
              onBug={onBug}
            />
          ) : (
            <>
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
            </>
          )}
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
          {editorLayout ? (
            <>
              {open && toolGame ? (
                <EditMenuWork
                  key={toolGame.id}
                  gameId={toolGame.id}
                  creatorId={creatorId}
                  workers={inbox.workers}
                  jobs={jobs}
                  requests={[...decisions, ...inbox.commands]}
                  reviews={inbox.reviews}
                  cover={game?.coverUrl}
                  onClose={onClose}
                />
              ) : null}
              <EditMenuPlaces
                onClose={onClose}
                onActivity={toolGame ? () => setView('activity') : onActivity}
                onVersions={toolGame ? () => setView('versions') : undefined}
                onSettings={gameSettings ? () => setView('settings') : undefined}
                leave={games ? { disabled: games.disabled, onSelect: leave } : undefined}
                admin={admin}
                resources={signedIn && open}
              />
            </>
          ) : open && toolGame ? (
            <GameToolTiles game={toolGame} tools={tools} onOpen={setView} />
          ) : null}
          <div className="mf-quiet">
            {sound ? (
              <GlassOrb aria-label="Sound" aria-expanded={soundOpen} onClick={() => setSoundOpen((value) => !value)}>
                <Icon name={sound.muted ? 'volumeOff' : 'volume'} />
              </GlassOrb>
            ) : null}
            {!editorLayout && ask ? (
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
            {!editorLayout && onBug ? (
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
              extraToggle={<ReadAloudToggle />}
            />
          ) : null}
        </div>
        {view && view !== 'more' && toolGame && !sheet ? (
          <GameTool
            tool={view}
            game={toolGame}
            showAllActivity={showAllActivity}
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
            {!editorLayout && onActivity && !toolGame ? (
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
            {editorLayout && toolGame ? (
              <>
                <GlassMenuItem onClick={() => setView('variants')}>
                  <Icon name="fork" /> Variants
                </GlassMenuItem>
                {toolGame.canManageAccess ? (
                  <GlassMenuItem onClick={() => setView('access')}>
                    <Icon name="person" /> Access
                  </GlassMenuItem>
                ) : null}
              </>
            ) : null}
            {!editorLayout || gameSettings ? (
              <Link className={ROW_LINK} to="/settings" onClick={onClose}>
                <Icon name="settings" />
                Settings
              </Link>
            ) : null}
            {admin && !editorLayout ? (
              <Link className={ROW_LINK} to="/admin" onClick={onClose}>
                <Icon name="admin" />
                Admin
              </Link>
            ) : null}
            {signedIn && open && !editorLayout ? <EnergySection onClose={onClose} /> : null}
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
    </div>
  );
}
