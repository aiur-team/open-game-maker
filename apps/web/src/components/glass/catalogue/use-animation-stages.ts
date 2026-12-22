import { useEffect, useRef, useState, type RefObject } from 'react';
import { AnimationStage } from './animation-stage';
import { installCapture } from './capture';
import type { PlaybackClock } from './playback-clock';

type Resources = readonly { path: string; url: string }[];
export type Clip = {
  name: string;
  duration_s: number;
  thumb?: string;
  source?: string;
  resources?: Resources;
  note?: string;
};

type StageOptions = {
  first: RefObject<HTMLCanvasElement | null>;
  second: RefObject<HTMLCanvasElement | null>;
  clock: RefObject<PlaybackClock>;
  loopRef: RefObject<boolean>;
  active?: Clip;
  secondary?: Clip;
  compare: boolean;
  useHero: boolean;
  source: string;
  resources?: Resources;
  rigSource?: string;
  defaultRigSource?: string;
  fallbackRigSource?: string;
  rigResources?: Resources;
  mannequin?: boolean;
  poseClips?: readonly Clip[];
  setTime(time: number): void;
};

export function poseKey(source: string, clip: string): string {
  return JSON.stringify([source, clip]);
}

function poseQueue(
  stage: AnimationStage,
  source: string,
  library: string,
  clips: readonly Clip[] | undefined,
  poses: Map<string, string>,
) {
  const pending = (clips ?? []).filter(
    (clip) => !clip.thumb && (clip.source ?? library) === source && !poses.has(poseKey(source, clip.name)),
  );
  if (!pending.length) return;
  const thumbnail = document.createElement('canvas');
  thumbnail.width = thumbnail.height = 88;
  let index = 0;
  return (all = false) => {
    if (index >= pending.length) return false;
    let changed = false;
    do {
      const clip = pending[index++];
      if (!clip) break;
      const pose = stage.capturePose(clip.name, thumbnail);
      if (pose) {
        poses.set(poseKey(source, clip.name), pose);
        changed = true;
      }
    } while (all && index < pending.length);
    return changed;
  };
}

function loadStage(
  stage: AnimationStage,
  source: string,
  name: string,
  activeRig?: string,
  resources?: Resources,
  rigResources?: Resources,
  fallbackRig?: string,
) {
  if (fallbackRig) return stage.load(source, name, undefined, resources, undefined, fallbackRig);
  if (rigResources?.length) return stage.load(source, name, activeRig, resources ?? [], rigResources);
  if (resources?.length) return stage.load(source, name, activeRig, resources);
  return activeRig ? stage.load(source, name, activeRig) : stage.load(source, name);
}

type StageDriver = Pick<
  StageOptions,
  'clock' | 'loopRef' | 'compare' | 'useHero' | 'mannequin' | 'source' | 'poseClips' | 'setTime'
> & {
  first: HTMLCanvasElement;
  second: HTMLCanvasElement | null;
  activeName: string;
  secondaryName?: string;
  activeSource: string;
  secondarySource: string;
  activeResources?: Resources;
  secondaryResources?: Resources;
  activeRig?: string;
  rigCompanions?: Resources;
  fallbackRig?: string;
  generatedPoses: Map<string, string>;
  setLoadedBaseRig(rig?: string): void;
  setError(error: boolean): void;
  setPoses(poses: ReadonlyMap<string, string>): void;
};

function runAnimationStages(driver: StageDriver) {
  const {
    first,
    second,
    clock,
    loopRef,
    compare,
    useHero,
    mannequin,
    source,
    poseClips,
    setTime,
    activeName,
    secondaryName,
    activeSource,
    secondarySource,
    activeResources,
    secondaryResources,
    activeRig,
    rigCompanions,
    fallbackRig,
    generatedPoses,
    setLoadedBaseRig,
    setError,
    setPoses,
  } = driver;
  const stages: AnimationStage[] = [];
  try {
    const neutral = !!mannequin && !activeRig;
    stages.push(new AnimationStage(first, compare ? 0.9 : 1.3, 0, 0.7, true, neutral));
    if (compare && second && secondaryName) stages.push(new AnimationStage(second, 0.9, 0, 0.7, true, neutral));
  } catch {
    stages.forEach((stage) => stage.dispose());
    setError(true);
    return;
  }
  let live = true;
  let loaded = false;
  setError(false);
  const ready = Promise.all(
    stages.map((stage, index) => {
      const load =
        index === 0
          ? loadStage(stage, activeSource, activeName, activeRig, activeResources, rigCompanions, fallbackRig)
          : loadStage(
              stage,
              secondarySource,
              secondaryName!,
              activeRig,
              secondaryResources,
              rigCompanions,
              fallbackRig,
            );
      return load.then(
        (rig) => {
          if (!live || index !== 0) return;
          loaded = true;
          if (!useHero) setLoadedBaseRig(rig);
        },
        () => {
          if (live) setError(true);
        },
      );
    }),
  );
  const makePoses = poseQueue(stages[0]!, activeSource, source, poseClips, generatedPoses);
  const drawPoses = (all = false) => {
    if (loaded && makePoses?.(all)) setPoses(new Map(generatedPoses));
  };
  let frame = 0;
  let lastUpdate = 0;
  let rendered = false;
  const draw = (timestamp: number) => {
    const elapsed = clock.current.frame(timestamp);
    if (rendered) drawPoses();
    stages.forEach((stage) => stage.render(elapsed, loopRef.current));
    rendered = loaded;
    if (timestamp - lastUpdate >= 100) {
      setTime(elapsed);
      lastUpdate = timestamp;
    }
    frame = requestAnimationFrame(draw);
  };
  const releaseCapture = installCapture(async (seconds) => {
    await ready;
    if (!live) return;
    drawPoses(true);
    stages.forEach((stage) => stage.render(seconds, loopRef.current));
    setTime(seconds);
  });
  if (!releaseCapture) frame = requestAnimationFrame(draw);
  return () => {
    live = false;
    releaseCapture?.();
    cancelAnimationFrame(frame);
    stages.forEach((stage) => stage.dispose());
  };
}

export function useAnimationStages({
  first,
  second,
  clock,
  loopRef,
  active,
  secondary,
  compare,
  useHero,
  source,
  resources,
  rigSource,
  defaultRigSource,
  fallbackRigSource,
  rigResources,
  mannequin,
  poseClips,
  setTime,
}: StageOptions) {
  const [error, setError] = useState(false);
  const [loadedBaseRig, setLoadedBaseRig] = useState<string>();
  const generatedPoses = useRef(new Map<string, string>());
  const [poses, setPoses] = useState<ReadonlyMap<string, string>>(() => new Map());
  const activeName = active?.name;
  const secondaryName = secondary?.name;
  const activeSource = active?.source ?? source;
  const secondarySource = secondary?.source ?? source;
  const activeResources = active?.resources ?? (activeSource === source ? resources : undefined);
  const secondaryResources = secondary?.resources ?? (secondarySource === source ? resources : undefined);
  const activeRig = useHero ? rigSource : defaultRigSource;
  const fallbackRig = activeRig || useHero ? undefined : fallbackRigSource;
  const rigCompanions = !useHero && activeRig ? rigResources : undefined;

  useEffect(() => {
    if (!first.current || !activeName) return;
    return runAnimationStages({
      first: first.current,
      second: second.current,
      clock,
      loopRef,
      compare,
      useHero,
      mannequin,
      source,
      poseClips,
      setTime,
      activeName,
      secondaryName,
      activeSource,
      secondarySource,
      activeResources,
      secondaryResources,
      activeRig,
      rigCompanions,
      fallbackRig,
      generatedPoses: generatedPoses.current,
      setLoadedBaseRig,
      setError,
      setPoses,
    });
  }, [
    first,
    second,
    clock,
    loopRef,
    setTime,
    activeSource,
    secondarySource,
    activeName,
    secondaryName,
    activeResources,
    secondaryResources,
    compare,
    activeRig,
    fallbackRig,
    rigCompanions,
    useHero,
    source,
    mannequin,
    poseClips,
  ]);
  return { error, loadedBaseRig, poses };
}
