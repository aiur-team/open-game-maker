import { loadSettings } from '../editor/hud/settings';
import { isStudioMuted } from '../../lib/sound/mute-state';
import type { StreamedChatMessage } from '../build-chat/stream';

type ReplyMessage = Pick<StreamedChatMessage, 'id' | 'actor' | 'kind' | 'text' | 'at'>;
import { isLiveVoiceActive, liveVoiceEvent } from './live';
import { changedEvent, loadVoicePreferences } from './settings';
import { cancelSpeech, enqueueSpeech } from './speech-queue';

const spokenIds = new Set<string>();

/** Read only new agent text, never replay the history delivered when a stream opens. */
export function createReplyReader(startedAt = Date.now()) {
  const seen = new Set<string>();
  const owner = Symbol('reply reader');
  let stopped = false;
  let studioMuted = isStudioMuted();
  const allowed = () => {
    try {
      return (
        loadVoicePreferences().readReplies &&
        !loadSettings().mute &&
        !studioMuted &&
        !document.hidden &&
        !isLiveVoiceActive()
      );
    } catch {
      return false;
    }
  };
  const changed = () => {
    if (!allowed()) cancelSpeech(owner);
  };
  const soundChanged = (event: Event) => {
    studioMuted = (event as CustomEvent<boolean>).detail;
    changed();
  };
  window.addEventListener(changedEvent, changed);
  window.addEventListener(liveVoiceEvent, changed);
  window.addEventListener('ogm:player-settings', changed);
  window.addEventListener('storage', changed);
  window.addEventListener('ogm:studio-muted', soundChanged);
  document.addEventListener('visibilitychange', changed);
  return {
    push(message: ReplyMessage) {
      if (stopped || seen.has(message.id)) return;
      seen.add(message.id);
      const at = Date.parse(message.at);
      if (
        !Number.isFinite(at) ||
        message.actor !== 'agent' ||
        message.kind !== 'text' ||
        !message.text?.trim() ||
        at < startedAt ||
        !allowed() ||
        spokenIds.has(message.id)
      )
        return;
      spokenIds.add(message.id);
      if (spokenIds.size > 2048) spokenIds.delete(spokenIds.values().next().value!);
      enqueueSpeech(owner, message.text);
    },
    dispose() {
      stopped = true;
      cancelSpeech(owner);
      window.removeEventListener(changedEvent, changed);
      window.removeEventListener(liveVoiceEvent, changed);
      window.removeEventListener('ogm:player-settings', changed);
      window.removeEventListener('storage', changed);
      window.removeEventListener('ogm:studio-muted', soundChanged);
      document.removeEventListener('visibilitychange', changed);
    },
  };
}
