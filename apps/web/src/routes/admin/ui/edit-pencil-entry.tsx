import { GlassEditButton, GlassHandoffCard, GlassRequestButton, GlassWaitingDot } from '../../../components/glass';
import type { Entry } from './catalogue';

export const EDIT_PENCIL_ENTRY: Entry = {
  id: 'edit-icon',
  name: 'GlassEditButton',
  status: 'preferred',
  rule: 'Every Edit action: the yellow create-tone circle with the edit pencil and the accessible name Edit; `wide` is the filled yellow pill beside Play on the opened game. Never colour an Edit control on a screen.',
  importLine: "import { GlassEditButton, GlassRequestButton } from '../components/glass';",
  exports: ['GlassEditButton'],
  material: 'glass',
  demo: () => (
    <div className="ui-demo-row">
      <GlassEditButton />
      <GlassEditButton size="sm" />
      <GlassEditButton disabled />
      <GlassEditButton wide />
    </div>
  ),
};

export const REQUEST_BUTTON_ENTRY: Entry = {
  id: 'request-button',
  name: 'GlassRequestButton',
  status: 'preferred',
  rule: 'Requests that wait for the viewer: the orange pill with the warning triangle, without a number, over a drifting light, still with reduced motion. It opens the list that answers them; label names what waits.',
  importLine: "import { GlassRequestButton } from '../components/glass';",
  exports: ['GlassRequestButton'],
  material: 'glass',
  demo: () => (
    <div className="ui-demo-row">
      <GlassRequestButton label="3 reviews waiting" />
    </div>
  ),
};

export const WAITING_DOT_ENTRY: Entry = {
  id: 'waiting-dot',
  name: 'GlassWaitingDot',
  status: 'use',
  rule: 'Something inside was not looked at yet: the Menu button’s orange mark at its smallest, without a number. label says what waits, for screen readers; it goes away once the thing was opened.',
  importLine: "import { GlassWaitingDot } from '../components/glass';",
  exports: ['GlassWaitingDot'],
  material: 'glass',
  demo: () => (
    <div className="ui-demo-row">
      <GlassWaitingDot label="A new scene" />
    </div>
  ),
};

export const HANDOFF_CARD_ENTRY: Entry = {
  id: 'handoff-card',
  name: 'GlassHandoffCard',
  status: 'use',
  rule: 'A request that became its own task, in the editor’s chat and in the list that opens under the Menu button for a moment. lookKey gives it the colours of its row in the task list. Lists of tasks use GlassWorkCard.',
  importLine: "import { GlassHandoffCard } from '../components/glass';",
  exports: ['GlassHandoffCard'],
  material: 'glass',
  demo: () => <GlassHandoffCard title="Goblin king boss" detail="Building" lookKey="401" onOpen={() => {}} />,
};
