import { gainEnvelope, type GainTarget } from './trailer-envelope.js';

/** A sound requested by the game, timed from the start of the recording. */
export type TrailerCue = {
  file: string;
  time: number;
  gain: number;
  loop?: boolean;
  rate?: number;
  length?: number;
  sourceStart?: number;
  fadeIn?: number;
  fadeOut?: number;
  loopPoints?: [number, number];
  busGain?: { initial: number; targets: GainTarget[] };
  duckGain?: { initial: number; targets: GainTarget[] };
};

/** Build an ffmpeg mix without interpolating file names into the filter graph. */
export function trailerAudioArgs(input: string, output: string, duration: number, cues: TrailerCue[]): string[] {
  const graph = cueGraph(duration, cues, 1);
  return [
    '-i',
    input,
    ...graph.inputs,
    '-filter_complex',
    `${graph.filters},alimiter=limit=0.891:level=0:latency=1[a]`,
    '-map',
    '0:v:0',
    '-map',
    '[a]',
    '-t',
    String(duration),
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-movflags',
    '+faststart',
    output,
  ];
}

/** Render a lossless, frame-timed stem, including gaps between cues. */
export function trailerStemArgs(output: string, duration: number, cues: TrailerCue[]): string[] {
  const graph = cueGraph(duration, cues, 0);
  return [
    ...graph.inputs,
    '-filter_complex',
    `${graph.filters}[a]`,
    '-map',
    '[a]',
    '-ac',
    '2',
    '-c:a',
    'pcm_f32le',
    output,
  ];
}

function cueGraph(duration: number, cues: TrailerCue[], firstInput: number): { inputs: string[]; filters: string } {
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('duration must be positive');
  for (const cue of cues) {
    if (
      !cue.file ||
      !Number.isFinite(cue.time) ||
      cue.time < 0 ||
      !Number.isFinite(cue.gain) ||
      cue.gain < 0 ||
      (cue.sourceStart !== undefined && (!Number.isFinite(cue.sourceStart) || cue.sourceStart < 0)) ||
      (cue.rate !== undefined && (!Number.isFinite(cue.rate) || cue.rate <= 0)) ||
      (cue.length !== undefined && (!Number.isFinite(cue.length) || cue.length <= 0)) ||
      (cue.loopPoints !== undefined &&
        (!Number.isFinite(cue.loopPoints[0]) ||
          !Number.isFinite(cue.loopPoints[1]) ||
          cue.loopPoints[0] < 0 ||
          cue.loopPoints[1] <= cue.loopPoints[0])) ||
      [cue.fadeIn, cue.fadeOut].some((n) => n !== undefined && (!Number.isFinite(n) || n < 0))
    )
      throw new Error('invalid trailer audio cue');
  }
  const inputs = cues.flatMap((cue) => [
    ...(cue.loop && !cue.loopPoints ? ['-stream_loop', '-1'] : []),
    '-i',
    cue.file,
  ]);
  const filters: string[] = [];
  cues.forEach((cue, i) => {
    let source = `[${i + firstInput}:a]aresample=48000`;
    if (cue.loopPoints) {
      const [start, end] = cue.loopPoints;
      const loop = `loop${i}`;
      if (start > 0) {
        filters.push(
          `${source},asplit=2[intro-src${i}][loop-src${i}]`,
          `[intro-src${i}]atrim=duration=${start},asetpts=PTS-STARTPTS[intro${i}]`,
          `[loop-src${i}]atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS,aloop=loop=-1:size=${Math.max(1, Math.round((end - start) * 48000))}[loop${i}]`,
          `[intro${i}][${loop}]concat=n=2:v=0:a=1[seq${i}]`,
        );
      } else {
        filters.push(
          `${source},atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS,aloop=loop=-1:size=${Math.max(1, Math.round((end - start) * 48000))}[seq${i}]`,
        );
      }
      source = `[seq${i}]`;
    }
    const parts = [source];
    if (cue.sourceStart) parts.push(`atrim=start=${cue.sourceStart}`, 'asetpts=PTS-STARTPTS');
    if (cue.rate !== undefined && cue.rate !== 1)
      parts.push(`asetrate=${Math.round(48000 * cue.rate)}`, 'aresample=48000');
    if (cue.length !== undefined) parts.push(`atrim=duration=${cue.length}`);
    if (cue.fadeIn) parts.push(`afade=t=in:st=0:d=${cue.fadeIn}`);
    if (cue.fadeOut && cue.length)
      parts.push(`afade=t=out:st=${Math.max(0, cue.length - cue.fadeOut)}:d=${cue.fadeOut}`);
    const envelopes = [
      ...(cue.busGain ? [gainEnvelope(cue.busGain.initial, cue.busGain.targets, cue.time)] : []),
      ...(cue.duckGain ? [gainEnvelope(cue.duckGain.initial, cue.duckGain.targets, cue.time)] : []),
    ];
    const volume = envelopes.length
      ? `volume='${cue.gain}*${envelopes.map((envelope) => `(${envelope})`).join('*')}':eval=frame`
      : `volume=${cue.gain}`;
    parts.push(volume, `adelay=${Math.round(cue.time * 1000)}:all=1[a${i}]`);
    filters.push(cue.loopPoints ? `${parts[0]}${parts.slice(1).join(',')}` : parts.join(','));
  });
  // A silent bed ensures the track spans the complete clip, including gaps and an empty cue list.
  filters.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${duration}[bed]`);
  filters.push(
    `[bed]${cues.map((_, i) => `[a${i}]`).join('')}amix=inputs=${cues.length + 1}:duration=first:normalize=0`,
  );
  return { inputs, filters: filters.join(';') };
}

/** The sidechain runs over the full trailer. Mixing in half of the dry music caps ducking at about 6 dB. */
export function trailerMixArgs(picture: string, music: string, sfxList: string, output: string): string[] {
  const filters = [
    // Match sample blocks before sidechaining, including the short blocks around WAV joins.
    '[1:a]asetnsamples=n=1024:p=0[bed]',
    '[2:a]asetpts=N/SR/TB,asetnsamples=n=1024:p=0,asplit=2[fx][trigger]',
    '[bed][trigger]sidechaincompress=threshold=0.02:ratio=10:attack=30:release=250:knee=1:detection=peak:mix=0.5[ducked]',
    '[ducked][fx]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.8414:level=0:latency=1[a]',
  ];
  return [
    '-i',
    picture,
    '-i',
    music,
    '-f',
    'concat',
    '-safe',
    '1',
    '-i',
    sfxList,
    '-filter_complex',
    filters.join(';'),
    '-map',
    '0:v:0',
    '-map',
    '[a]',
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-movflags',
    '+faststart',
    output,
  ];
}
