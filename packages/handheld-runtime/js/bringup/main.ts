import { calibrationClock, FRAME_COUNT, runCpuBench, runFrameBench, runSignBench } from './bench.js';
import { pressedCodes, readButtons, readYesOrNo, waitForPress } from './buttons.js';
import { buildReport, initialSteps, maxGameClockMHz, reportStem, summarizeReport } from './report.js';
import type { BlobsBench, BringupSteps } from './report.js';
import { nextFrame, runtime } from './runtime.js';
import { line, rect, screen, testCard } from './screen.js';

const { fs, sys } = runtime;
const step = sys.env('OGM_BRINGUP_STEP');
const requestedPresenter = sys.env('OGM_BRINGUP_PRESENTER');
const emulated = sys.env('OGM_BRINGUP_EMULATED') === '1';
const output = sys.env('OGM_BRINGUP');
const scratch = sys.env('OGM_RUN');
const power = 116;

async function orientation(steps: BringupSteps, name: 'fbdev' | 'sdl2', runPath: string): Promise<number> {
  const firstPresenter = steps.firstKey === null;
  if (firstPresenter) {
    screen(1, 'OGM Bring-up', 'Press any button to start');
    const first = await waitForPress((code) => code !== power, 60 * 60);
    if (first === null) {
      console.error('No evdev key received on the welcome screen');
      return 1;
    }
    steps.firstKey = first;
    steps.diagnosticFirstFrameMs = sys.bringupMetrics().firstFrameMs;
    await readButtons(steps.buttons, emulated, 'directions');
  }
  testCard(name === 'sdl2' ? 3 : 2, name, firstPresenter);
  const answer = await readYesOrNo(steps.buttons);
  const metrics = sys.bringupMetrics();
  const presenter = steps.presenters[name];
  presenter.available = emulated || metrics.presenter === name;
  if (presenter.available) {
    presenter.orientationOk = answer;
    if (!emulated) {
      presenter.rotate180 = metrics.rotate180;
      presenter.size = { width: metrics.width, height: metrics.height };
    }
  }
  if (presenter.orientationOk && !fs.readText(`${runPath}/preferred-presenter`)) {
    fs.writeAtomic(`${runPath}/preferred-presenter`, name);
  }
  return 0;
}

async function recordLid(steps: BringupSteps, runPath: string): Promise<void> {
  screen(5, 'Lid', 'Close it, count to 3, then open it');
  await nextFrame();
  fs.writeAtomic(`${runPath}/lid-ready`, '1\n');
  const lid = steps.lid;
  const start = sys.nowMs();
  let previousWall = start;
  let previous = -1;
  let closed: (typeof lid.timeline)[number] | undefined;
  for (let tick = 0; tick < 900; tick++) {
    await nextFrame();
    const wall = sys.nowMs();
    const value = sys.lid();
    if (pressedCodes().includes(power)) lid.powerKeySeen = true;
    if (value >= 0) {
      lid.sensor = true;
      lid.wallGapMs = Math.max(lid.wallGapMs ?? 0, wall - previousWall);
      if (value !== previous) {
        const sample = { atMs: Math.max(0, wall - start), tick, value };
        lid.timeline.push(sample);
        if (value === 0) closed = sample;
        if (value === 1 && closed) {
          lid.closedMs = sample.atMs - closed.atMs;
          // The reopen tick counts as time after the lid was closed.
          lid.ticksWhileClosed = sample.tick - closed.tick - 1;
          return;
        }
      }
    } else if (!lid.sensor && tick >= 300) {
      return;
    }
    previous = value;
    previousWall = wall;
  }
}

async function recordAudio(steps: BringupSteps): Promise<void> {
  screen(6, 'Sound', 'Listen for a short beep');
  steps.audio.sink = emulated ? null : sys.bringupMetrics().audioSink;
  const toneStarted = sys.bringupTone();
  if (!emulated && !toneStarted) console.warn('OSS test tone could not start');
  for (let tick = 0; tick < (emulated ? 3 : 65); tick++) {
    await nextFrame();
    pressedCodes();
  }
  screen(6, 'Sound', 'Heard the beep? Up = yes, Down = no');
  steps.audio.heard = await readYesOrNo(steps.buttons);
}

async function measure(steps: BringupSteps, name: 'fbdev' | 'sdl2'): Promise<void> {
  const mode = sys.env('OGM_BRINGUP_MODE');
  const clock = sys.env('OGM_BRINGUP_CLOCK');
  if ((mode !== '640x480' && mode !== '752x560') || (clock !== 'game' && clock !== 'ui')) {
    throw new Error('Invalid bring-up bench mode or clock');
  }
  screen(7, 'Bench', `${mode} ${name} ${clock} clock`);
  // The presenter publishes its metrics after the first tick's JS jobs.
  await nextFrame();
  await nextFrame();
  const metrics = sys.bringupMetrics();
  const matches = emulated || metrics.presenter === name;
  if (!matches) {
    console.warn(`${name} fell back to ${metrics.presenter}; no ${name} timing recorded`);
  }
  let ram: number | null = null;
  if (matches) {
    const result = await runFrameBench(
      mode,
      clock,
      metrics.clockMHz,
      (frame, sample) => {
        const width = runtime.canvas.width;
        const bottom = runtime.canvas.height - 7;
        rect(8, bottom, width - 16, 3, '#476073');
        rect(8, bottom, Math.floor(((width - 16) * (frame + 1)) / FRAME_COUNT), 3, '#65e2aa');
        if (!emulated && sample) ram = sample.memAvailableKb;
      },
      emulated,
    );
    if (result) {
      const presenter = steps.presenters[name];
      presenter.available = true;
      presenter.frames.push(result);
    }
    if (result && clock === 'game' && mode === '640x480' && ram !== null) {
      steps.memAvailableDuringBenchKb = Math.min(steps.memAvailableDuringBenchKb ?? ram, ram);
    }
  }
  const recordedClock = calibrationClock(steps.cpu);
  const needsCpuSample = steps.cpu.msPerTick === null || (!emulated && recordedClock < maxGameClockMHz);
  if (clock === 'game' && mode === '640x480' && needsCpuSample) {
    screen(7, 'Bench', 'Measuring QuickJS and signing');
    await nextFrame();
    const cpu = runCpuBench(emulated);
    if (steps.cpu.msPerTick === null || calibrationClock(cpu) > recordedClock) steps.cpu = cpu;
    if (steps.signMs.p50 === null) steps.signMs = runSignBench();
  }
}

async function finish(steps: BringupSteps, outPath: string, runPath: string): Promise<void> {
  const blobs = fs.readText(`${runPath}/blobs-spike.json`);
  if (blobs) steps.blobs = JSON.parse(blobs) as BlobsBench;
  const startup = fs.readText(`${runPath}/startup.json`);
  if (startup) {
    const timings = JSON.parse(startup) as BringupSteps['parseMs'] & { playerFirstFrameMs: number | null };
    steps.parseMs = { host: timings.host, player: timings.player };
    steps.playerFirstFrameMs = timings.playerFirstFrameMs;
  }
  const report = buildReport(fs.readText(`${outPath}/sys.txt`) ?? '', steps);
  const summary = summarizeReport(report);
  const path = `${outPath}/${reportStem(report)}`;
  fs.writeAtomic(`${path}.json`, JSON.stringify(report, null, 2) + '\n');
  fs.writeAtomic(`${path}.txt`, summary + '\n');
  const centre = runtime.canvas.width / 2;
  screen(8, report.verdict.go ? 'GO' : 'NO-GO', 'Report saved. Take photo 2.');
  for (const [index, metric] of summary.split('\n').slice(1, 7).entries()) {
    line(metric, centre, 66 + index * 15, 1);
  }
  rect(49, 160, runtime.canvas.width - 98, 2, '#476073');
  line(report.blobsVerdict.go ? 'Blobs GO' : 'Blobs NO-GO', centre, 174, 2);
  line('Press any button to exit', centre, 198, 1);
  await waitForPress((code) => code !== power, 60 * 60);
}

async function main(): Promise<void> {
  const name = requestedPresenter === 'sdl2' ? 'sdl2' : 'fbdev';
  if (step === 'probe') {
    rect(0, 0, runtime.canvas.width, runtime.canvas.height, '#121824');
    await nextFrame();
    await nextFrame();
    sys.exit(emulated || sys.bringupMetrics().presenter === name ? 0 : 22);
    return;
  }
  if (!output || !scratch) throw new Error('Bring-up directories are required');
  const path = `${scratch}/steps.json`;
  const saved = fs.readText(path);
  const steps = saved ? (JSON.parse(saved) as BringupSteps) : initialSteps(emulated);
  if (step === 'fbdev' || step === 'sdl2') {
    const status = await orientation(steps, step, scratch);
    if (status) {
      sys.exit(status);
      return;
    }
  } else if (step === 'controls') {
    await readButtons(steps.buttons, emulated, 'remaining');
    await recordLid(steps, scratch);
    await recordAudio(steps);
  } else if (step === 'bench') {
    await measure(steps, name);
  } else if (step === 'summary') {
    await finish(steps, output, scratch);
  } else {
    throw new Error(`Unknown bring-up step ${step}`);
  }
  fs.writeAtomic(path, JSON.stringify(steps));
  sys.exit(0);
}

void main();
