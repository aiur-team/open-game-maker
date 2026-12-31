import { Icon } from '../../../../components/Icon';
import {
  GlassReviewFrame,
  GlassReviewChoice,
  GlassReviewOutcome,
  GlassReviewOrb,
  GlassReviewPlay,
  ReviewGlyph,
  GlassReplyButton,
  GlassTaskContext,
  GlassTaskLinks,
  GlassTicketWindowHeader,
  GlassActivityBanner,
  GlassCover,
  GlassMenuItem,
  GlassPane,
  GlassScrollParallax,
  GlassStatus,
  GlassTag,
  GlassTaskBack,
  GlassTaskCard,
  GlassTaskMenu,
  GlassTaskPast,
  GlassTaskRows,
  GlassTaskSection,
  GlassTrailer,
  GlassWorkCard,
} from '../../../../components/glass';
import { EMPTY_STATE_ENTRY, WORK_CARD_ENTRY } from '../canvas-catalogue';
import { lib, Row, type Collection } from './shared';

// GlassTaskKindTile, Scope, Message, Loading and Toast are shown on the Tasks screen itself.
const TASK_PARTS = [
  'GlassTaskBack',
  'GlassTaskCard',
  'GlassTaskKindTile',
  'GlassTaskLoading',
  'GlassTaskMenu',
  'GlassTaskMessage',
  'GlassTaskPast',
  'GlassTaskScope',
  'GlassTaskToast',
];

export const CARDS_COLLECTION: Collection = {
  id: 'cards',
  title: 'Cards and panels',
  rule: 'Every surface that groups content is a GlassPane; a picture card is a GlassCover. Never a div with its own blur and border.',
  entries: [
    {
      id: 'glass-pane',
      name: 'GlassPane',
      status: 'preferred',
      rule: 'Cards, groups and floating panels. Use the card surface for content, strong for floating panels, tint for a state, and material="canvas" for the UX canvas’s flat card on a screen ported from a canvas board. edge="cut" is the canvas’s .gb edge, light above and below and dark at the sides.',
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
          <GlassPane material="canvas" className="ui-demo-card">
            Canvas
          </GlassPane>
          <GlassPane edge="cut" className="ui-demo-card">
            Cut edge
          </GlassPane>
        </Row>
      ),
    },
    WORK_CARD_ENTRY,
    {
      id: 'glass-menu-card',
      name: 'GlassMenuItem as card',
      status: 'use',
      rule: 'A card that opens a task. Pass a still when available, and use the attention rim for work that needs you.',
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
    {
      id: 'glass-task-parts',
      name: 'Tasks screen parts',
      status: 'use',
      rule: 'For Tasks and Requests: use the Activity-style request row with option letters or a historical verdict for the approved review layout. Wrap these parts in .task-screen.',
      importLine: lib(...TASK_PARTS),
      exports: [...TASK_PARTS],
      material: 'glass',
      demo: () => (
        <div className="task-screen">
          <Row>
            <GlassTaskBack aria-label="Back" />
            <GlassTaskMenu aria-label="Menu" percent={40} badge={1} />
          </Row>
          <GlassTaskCard
            kind="Image"
            question="Which bend reads better?"
            game="Dusk Helm"
            age="5m"
            meta="Round 3"
            openLabel="Open task"
            onOpen={() => {}}
            dismissLabel="Dismiss task"
            onDismiss={() => {}}
          />
          <GlassTaskPast question="Which way should the road bend?" verdict="Picked B" when="Round 2 · 2d" />
        </div>
      ),
    },
    {
      id: 'glass-task-section',
      name: 'Request and task lists',
      status: 'preferred',
      rule: 'One list of requests or tasks: rows share one card, attention puts the orange frame and glow on requests that wait on the creator, a row’s group names its game in a list of every game’s, and finished rows open in line behind the button. Wrap it in .task-screen.',
      importLine: lib('GlassTaskSection', 'GlassTaskRows'),
      exports: ['GlassTaskSection', 'GlassTaskRows'],
      material: 'glass',
      demo: () => (
        <div className="task-screen">
          <div className="task-list">
            <GlassTaskSection
              label="Requests"
              attention
              count={2}
              past={{
                label: 'Past Requests',
                count: 1,
                rows: [
                  {
                    key: 'doors',
                    node: (
                      <GlassTaskCard
                        kind="Image"
                        question="Do the doors sit right now?"
                        optionCount={0}
                        requestPast
                        requestBadge={<GlassReviewOutcome verdict="up" />}
                        age="1h"
                        openLabel="Open past request: Do the doors sit right now?, Thumbs up"
                        onOpen={() => {}}
                      />
                    ),
                  },
                ],
              }}
            >
              <GlassTaskRows
                attention
                rows={['Which bend reads better?', 'Which torch fits?'].map((question, index) => ({
                  key: question,
                  group: ['Dusk Helm', 'Goblin Cellar'][index],
                  node: (
                    <GlassTaskCard
                      kind="Image"
                      question={question}
                      optionCount={3 - index}
                      requestBadge="Round 1"
                      age="5m"
                      openLabel={`Open request: ${question}`}
                      onOpen={() => {}}
                    />
                  ),
                }))}
              />
            </GlassTaskSection>
            <GlassTaskSection label="Tasks" count={1}>
              <GlassTaskRows
                rows={[
                  {
                    key: 'road',
                    node: (
                      <GlassWorkCard
                        variant="activity"
                        className="review-task"
                        title="Forest road"
                        fallbackKey="road"
                        progress={55}
                        status={<GlassStatus tone="work">Working</GlassStatus>}
                        onSelect={() => {}}
                      />
                    ),
                  },
                ]}
              />
            </GlassTaskSection>
          </div>
        </div>
      ),
    },
    {
      id: 'glass-review-parts',
      name: 'Review card',
      status: 'preferred',
      rule: 'One review frame and option layout for every request context. The viewer, verdict pills and reply controls use the same visual language in the chat and request list.',
      importLine: lib(
        'GlassReviewFrame',
        'GlassReviewChoice',
        'GlassReviewOutcome',
        'GlassReviewOrb',
        'GlassReviewPlay',
        'GlassReviewViewer',
        'GlassReviewDetail',
        'ReviewGlyph',
        'GlassReviewDock',
        'GlassReplyButton',
        'GlassReplyDraft',
        'GlassReplyMessage',
      ),
      exports: [
        'GlassReviewFrame',
        'GlassReviewChoice',
        'GlassReviewOutcome',
        'GlassReviewOrb',
        'GlassReviewPlay',
        'GlassReviewViewer',
        'GlassReviewDetail',
        'ReviewGlyph',
        'GlassReviewDock',
        'GlassReplyButton',
        'GlassReplyDraft',
        'GlassReplyMessage',
      ],
      material: 'glass',
      demo: () => (
        <div className="ogm-board">
          <GlassReviewFrame
            title="Which bend reads better?"
            heading={<span className="pill you">Round 3</span>}
            actions={
              <GlassReviewOrb aria-label="Collapse review">
                <ReviewGlyph name="fold" />
              </GlassReviewOrb>
            }
          >
            <div className="rv-ab">
              <GlassReviewChoice letter="A" label="Wide bend" onOpen={() => {}} onPick={() => {}}>
                <span>Wide bend</span>
              </GlassReviewChoice>
              <GlassReviewChoice letter="B" label="Tight bend" verdict="up" onOpen={() => {}} onPick={() => {}}>
                <span>Tight bend</span>
              </GlassReviewChoice>
            </div>
            <GlassReviewPlay onPlay={() => {}} />
          </GlassReviewFrame>
          <div className="ui-demo-row">
            <GlassReviewOutcome verdict="up" />
            <GlassReviewOutcome verdict="down" />
            <GlassReviewOutcome verdict="changes" />
            <GlassReplyButton review onReply={() => {}} />
          </div>
        </div>
      ),
    },
    {
      id: 'glass-ticket-parts',
      name: 'Task window',
      status: 'use',
      rule: 'The desktop header of a task’s window, the card with where the task stands, and its GitHub links. Wrap them in .ogm-board.',
      importLine: lib('GlassTicketWindowHeader', 'GlassTaskContext', 'GlassTaskLinks'),
      exports: ['GlassTicketWindowHeader', 'GlassTaskContext', 'GlassTaskLinks'],
      material: 'glass',
      demo: () => (
        <div className="ogm-board">
          <GlassTicketWindowHeader title="Forest road" image="/proto/art/goblin-play.webp" onClose={() => {}} />
          <GlassTaskContext
            status={{ tone: 'work', label: 'Working' }}
            facts={['Build', 'Running 2 h 14 min', 'About 2 h left']}
            percent={55}
          />
          <div className="ogm-board ogm-task-links">
            <GlassTaskLinks
              issueUrl="https://github.com/example/games/issues/41"
              pull={{ number: 66, url: 'https://github.com/example/games/pull/66', state: 'open' }}
              copied={false}
              onCopy={() => {}}
            />
          </div>
        </div>
      ),
    },
    {
      id: 'glass-trailer',
      name: 'GlassTrailer',
      status: 'preferred',
      rule: 'One trailer player across the games list, game page, versions and review cards, with a full-screen layer that continues the same video element.',
      importLine: lib('GlassTrailer'),
      exports: ['GlassTrailer'],
      material: 'glass',
      demo: () => (
        <div className="ui-demo-cover">
          <GlassTrailer
            src="/proto/art/goblin-play.webp"
            poster="/proto/art/goblin-play.webp"
            label="Trailer preview"
            muted
            preload="none"
          />
        </div>
      ),
    },
  ],
};
