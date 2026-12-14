import { useState } from 'react';
import { GlassVoiceControls, GlassVoiceOrb, GlassVoiceTimer } from '../../../components/glass';
import type { Entry } from './catalogue';

function VoiceLiveDemo() {
  const [muted, setMuted] = useState(false);
  return (
    <>
      <div className="ui-demo-voice-orb">
        <GlassVoiceOrb muted={muted} label={muted ? 'Muted' : 'Agent speaking'} />
      </div>
      <div className="ui-demo-row">
        <GlassVoiceTimer elapsed="0:42" />
      </div>
      <div className="ui-demo-row">
        <GlassVoiceControls
          muted={muted}
          onMute={() => setMuted(!muted)}
          onEnd={() => setMuted(false)}
          onChat={() => setMuted(false)}
        />
      </div>
    </>
  );
}

export const VOICE_LIVE_ENTRY: Entry = {
  id: 'glass-live-voice',
  name: 'GlassVoiceOrb, GlassVoiceTimer, GlassVoiceControls',
  status: 'use',
  rule: 'Use the breathing orb, timer and call controls in the full-screen GlassDialog live-voice variant.',
  importLine: "import { GlassVoiceOrb, GlassVoiceTimer, GlassVoiceControls } from '../components/glass';",
  exports: ['GlassVoiceOrb', 'GlassVoiceTimer', 'GlassVoiceControls'],
  material: 'glass',
  demo: VoiceLiveDemo,
};
