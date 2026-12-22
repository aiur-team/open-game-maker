import { useState } from 'react';

import {
  GlassBackgroundPreview,
  GlassLogoLoading,
  GlassLogoPreview,
  GlassWorkingLine,
} from '../../../components/glass';

const title = 'Dusk Helm';

/** The New Game image areas: the logo on its transparency grid, and a background with the logo on top and its eye. */
export function LogoPreviewsDemo() {
  const [logoHidden, setLogoHidden] = useState(false);
  return (
    <div className="ui-demo-chat">
      <GlassLogoPreview title={title} logo="/brand/logo.webp" style={{ aspectRatio: '16 / 9' }} />
      <GlassBackgroundPreview
        title={title}
        background="/brand/logo.webp"
        logo="/brand/logo.webp"
        logoHidden={logoHidden}
        onToggleLogo={() => setLogoHidden((hidden) => !hidden)}
        style={{ aspectRatio: '3 / 2' }}
      />
    </div>
  );
}

/** While an image renders: the option tile's placeholder and the agent's working line in the chat. */
export function ImageWorkingDemo() {
  return (
    <div className="ui-demo-chat">
      <GlassLogoLoading />
      <GlassWorkingLine label="Making the logo" />
    </div>
  );
}
