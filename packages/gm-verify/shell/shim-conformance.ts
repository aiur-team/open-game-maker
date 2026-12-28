import type { GameFrame, GameLoadEvent } from '@gm/host';
import type { PlayerSettings } from '@ogm/contracts';

export function shimConformanceShell() {
  const stats = { bridgeReady: false, startupHold: false, progress: 0, completions: 0, hostPauses: 0 };
  const settings: PlayerSettings = { mute: false, volume: 1, textScale: 1, reduceMotion: false };
  let pause: (() => boolean) | undefined;
  let resumePointer: (() => void) | undefined;
  return {
    requestPause() {
      return pause?.() ?? false;
    },
    resumePointer() {
      resumePointer?.();
    },
    ready(startupHold: boolean) {
      stats.bridgeReady = true;
      stats.startupHold = startupHold;
    },
    load(event: GameLoadEvent) {
      if (event.t === 'load.progress') stats.progress += 1;
      if (event.t === 'load.done') stats.completions += 1;
    },
    attach(frame: GameFrame, onResume?: () => void) {
      let paused = true;
      pause = () => {
        if (paused) return false;
        paused = true;
        stats.hostPauses += 1;
        frame.gamepads.setMode('edit');
        frame.send('lifecycle.pause', {});
        return true;
      };
      const neutral = () => {
        if (paused) return;
        frame.gamepads.setMode('edit');
        frame.gamepads.setMode('play');
      };
      const resume = () => {
        paused = false;
        onResume?.();
        frame.gamepads.setMode('play');
        frame.send('lifecycle.resume', {});
      };
      resumePointer = () => {
        if (!paused) return;
        resume();
        frame.send('navigation.menuResume', {});
      };
      frame.on('host.pause', pause);
      window.addEventListener('keydown', (event) => {
        if (event.code === 'Escape' && !event.repeat) pause?.();
      });
      window.addEventListener('blur', neutral);
      for (const type of ['net.event', 'net.ready', 'net.start.request', 'net.end.request', 'net.room.leave'] as const)
        frame.on(type, (payload) => {
          const room: unknown = Reflect.get(window, '__ogmConformanceRoom');
          if (typeof room === 'function') Reflect.apply(room, undefined, [type, payload]);
        });
      Reflect.set(window, '__ogmConformanceHost', {
        observe: () => ({ ...stats }),
        releaseStartup() {
          stats.startupHold = false;
          resume();
        },
        resume() {
          resume();
          frame.send('navigation.menuResume', {});
        },
        setVolume(volume: number, mute: boolean) {
          frame.setSettings({ ...settings, volume, mute });
        },
        restore: frame.restoreSave,
        capture: frame.captureSave,
        poll: () => frame.gamepads.poll(),
        /** Plays the room to the game (`net.*`), and hears from `__ogmConformanceRoom` what the game says to it. */
        sendRoom: frame.send,
        leavePage: pause,
      });
    },
  };
}
