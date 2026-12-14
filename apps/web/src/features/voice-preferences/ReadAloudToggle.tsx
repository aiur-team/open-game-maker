import { Icon } from '../../components/Icon';
import { GlassOrb } from '../../components/glass';
import { saveVoicePreferences } from './settings';
import { useVoicePreferences } from './useVoicePreferences';

/** Read replies aloud, switched from the conversation that is doing the talking. */
export function ReadAloudToggle() {
  const preferences = useVoicePreferences();
  const { readReplies } = preferences;
  return (
    <GlassOrb
      size="sm"
      className="read-aloud"
      aria-label="Read replies aloud"
      aria-pressed={readReplies}
      onClick={() => saveVoicePreferences({ ...preferences, readReplies: !readReplies })}
    >
      <Icon name={readReplies ? 'soundOn' : 'soundOff'} />
    </GlassOrb>
  );
}
