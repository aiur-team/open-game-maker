import { createRoot } from 'react-dom/client';
import { GlassButton, GlassPane } from '../../src/components/glass/Glass';
import { GlassDialog } from '../../src/components/glass/GlassDialog';
import { MenuPanel } from '../../src/features/game-menu/family/MenuPanel';
import { PlayRoot } from '../../src/features/game-menu/family/PlayRoot';
import '../../src/tokens.css';
import '../../src/glass-tokens.css';
import '../../src/routes/admin/ui/ui-library.css';
import './rims.css';

const query = new URLSearchParams(window.location.search);
const kind = query.get('kind');
const backdrop = query.get('backdrop') === 'light' ? 'light' : 'dark';
document.documentElement.dataset.backdrop = backdrop;

const noop = () => {};

function Specimen() {
  switch (kind) {
    case 'button':
      return <GlassButton data-rim-specimen>Edit</GlassButton>;
    case 'card':
      return (
        <GlassPane className="ui-demo-card" data-rim-specimen>
          Pane
        </GlassPane>
      );
    case 'tinted-card':
      return (
        <GlassPane className="ui-demo-card" tint="go" data-rim-specimen>
          Tint
        </GlassPane>
      );
    case 'modal':
      return (
        <GlassDialog title="Leave game?" onClose={noop}>
          <div className="ui-demo-row">
            <GlassButton tone="ghost" onClick={noop}>
              Stay
            </GlassButton>
            <GlassButton tone="danger" onClick={noop}>
              Leave
            </GlassButton>
          </div>
        </GlassDialog>
      );
    case 'pause':
      return (
        <div className="platform-pause-shade mf mf-shade">
          <MenuPanel label="Paused" title="Paused">
            <PlayRoot
              settings={{ volume: 1, mute: false, textScale: 1, reduceMotion: false }}
              onSettings={noop}
              resumeRef={null}
              onResume={noop}
              onRestart={noop}
              onLeave={noop}
              onMore={noop}
            />
          </MenuPanel>
        </div>
      );
    default:
      return <p>Choose a button, card, modal or pause specimen.</p>;
  }
}

createRoot(document.getElementById('root')!).render(<Specimen />);
