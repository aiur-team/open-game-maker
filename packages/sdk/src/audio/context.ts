export type BusName = 'music' | 'sfx' | 'amb' | 'voice';
export type AudioBuses = Record<BusName, GainNode>;

export interface MusicBusControls {
  lowPass(frequencyHz: number, timeConstant?: number): void;
  duck(amount: number, timeConstant?: number): void;
  unduck(timeConstant?: number): void;
}

export const BUS_GAINS = {
  music: 0.45,
  sfx: 0.8,
  amb: 0.6,
  voice: 1,
} as const satisfies Record<BusName, number>;

type AudioWindow = Window & {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
};

export interface AudioGraph {
  context: AudioContext;
  master: GainNode;
  soundVolume: GainNode;
  musicVolume: GainNode;
  buses: AudioBuses;
  musicControls: MusicBusControls;
}

export function createAudioGraph(win: Window, AudioContextCtor?: typeof AudioContext): AudioGraph {
  const audioWindow = win as AudioWindow;
  const Context = AudioContextCtor ?? audioWindow.AudioContext ?? audioWindow.webkitAudioContext;
  if (!Context) throw new Error('Web Audio is unavailable');

  const context = new Context();
  const master = context.createGain();
  master.connect(context.destination);
  const soundVolume = context.createGain();
  const musicVolume = context.createGain();
  const musicFilter = context.createBiquadFilter();
  const musicDuck = context.createGain();
  musicFilter.type = 'lowpass';
  musicFilter.frequency.value = 22_050;
  musicDuck.gain.value = 1;
  soundVolume.connect(master);
  musicVolume.connect(musicFilter).connect(musicDuck).connect(master);

  const buses = Object.fromEntries(
    Object.entries(BUS_GAINS).map(([name, value]) => {
      const bus = context.createGain();
      bus.gain.value = value;
      bus.connect(name === 'music' ? musicVolume : soundVolume);
      return [name, bus];
    }),
  ) as AudioBuses;

  const musicControls: MusicBusControls = {
    lowPass(frequencyHz, timeConstant = 0.04) {
      musicFilter.frequency.setTargetAtTime(
        Math.max(20, Math.min(context.sampleRate / 2, frequencyHz)),
        context.currentTime,
        Math.max(0.001, timeConstant),
      );
    },
    duck(amount, timeConstant = 0.08) {
      musicDuck.gain.setTargetAtTime(
        Math.max(0, Math.min(1, amount)),
        context.currentTime,
        Math.max(0.001, timeConstant),
      );
    },
    unduck(timeConstant = 0.25) {
      musicDuck.gain.setTargetAtTime(1, context.currentTime, Math.max(0.001, timeConstant));
    },
  };

  return { context, master, soundVolume, musicVolume, buses, musicControls };
}
