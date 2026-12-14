const active = new Set<symbol>();
export const liveVoiceEvent = 'ogm:live-voice';
export const isLiveVoiceActive = () => active.size > 0;
export function beginLiveVoice(): () => void {
  const id = Symbol('voice session');
  active.add(id);
  window.dispatchEvent(new Event(liveVoiceEvent));
  return () => {
    if (active.delete(id)) window.dispatchEvent(new Event(liveVoiceEvent));
  };
}
