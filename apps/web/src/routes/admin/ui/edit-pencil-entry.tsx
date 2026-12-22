import { GlassEditButton, GlassRequestButton } from '../../../components/glass';
import type { Entry } from './catalogue';

export const EDIT_PENCIL_ENTRY: Entry = {
  id: 'edit-icon',
  name: 'GlassEditButton',
  status: 'preferred',
  rule: 'Every Edit action: the yellow create-tone circle with the edit pencil and the accessible name Edit; `wide` is the gold glass pill beside Play on the opened game. Never colour an Edit control on a screen.',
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
  rule: 'Requests that wait for the viewer: the orange pill with the request icon and their number over a drifting light, still with reduced motion. It opens the list that answers them; label names what waits.',
  importLine: "import { GlassRequestButton } from '../components/glass';",
  exports: ['GlassRequestButton'],
  material: 'glass',
  demo: () => (
    <div className="ui-demo-row">
      <GlassRequestButton count={3} label="3 reviews waiting" />
    </div>
  ),
};
