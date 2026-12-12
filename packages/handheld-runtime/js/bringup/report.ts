import { z } from 'zod';

import profile from '../../../host/src/profiles/miyoo-mini-flip.json' with { type: 'json' };

export const requiredButtonCodes = Object.fromEntries(
  Object.entries(profile.source.keys).map(([code, target]) => [target, Number(code)]),
);
export const optionalButtonCodes = { 'vol-up': 115, 'vol-down': 114 };
const buttonCodes: Record<string, number> = { ...requiredButtonCodes, ...optionalButtonCodes };
const buttonLabels: Record<string, string> = { ...profile.faceLabels, 'vol-up': 'Vol+', 'vol-down': 'Vol−' };
const app = 'ogm-bringup 0.1.0';
const maxFrameMs = 33.3;
export const maxGameClockMHz = 1400;
const minimumMemKb = 65_536;

const count = z.number().int().nonnegative();
const measurement = z.number().nonnegative();
const text = z.string().min(1).nullable();
const timestamp = z.iso.datetime();
const frameBench = z.object({
  mode: z.enum(['640x480', '752x560']),
  clock: z.enum(['game', 'ui']),
  clockMHz: count.nullable(),
  p50Ms: measurement,
  p95Ms: measurement,
  fps: measurement,
});

export type FrameBench = z.infer<typeof frameBench>;

const presenter = z.object({
  available: z.boolean(),
  orientationOk: z.boolean().nullable(),
  rotate180: z.boolean().nullable(),
  size: z.object({ width: count, height: count }).nullable(),
  frames: z.array(frameBench),
});

export type PresenterResult = z.infer<typeof presenter>;

const button = z.object({
  target: z.string(),
  label: z.string(),
  expected: count,
  got: z.array(count),
  match: z.boolean(),
});

export type ButtonResult = z.infer<typeof button>;

const lid = z.object({
  sensor: z.boolean(),
  closedMs: measurement.nullable(),
  ticksWhileClosed: count.nullable(),
  powerKeySeen: z.boolean(),
  timeline: z.array(z.object({ atMs: measurement, value: count, tick: count })),
  wallGapMs: measurement.nullable(),
});

const audio = z.object({ sink: text, heard: z.boolean().nullable() });
const cpu = z.object({
  clockMHz: count.nullable(),
  msPerTick: measurement.nullable(),
  workUnits: count.nullable(),
  msPerWorkUnit: measurement.nullable(),
});
const signMs = z.object({ p50: measurement.nullable(), max: measurement.nullable() });
const parseMs = z.object({ host: measurement.nullable(), player: measurement.nullable() });
const presenters = z.object({ fbdev: presenter, sdl2: presenter });
const blobsStyles = ['colour-pair', 'tetromino'] as const;
const blobsSample = z.object({
  style: z.enum(blobsStyles),
  level: z.literal([1, 2, 3, 4, 5]),
  roundTickLimit: count.positive(),
  ticks: count,
  stalled: z.boolean(),
  rulesMsPerTick: measurement,
  search: z.object({
    samples: count,
    p50Ms: measurement.nullable(),
    p90Ms: measurement.nullable(),
    maxMs: measurement.nullable(),
  }),
  placementBudgetMs: measurement.nullable(),
  deadlineMisses: count.nullable(),
});
const blobsBench = z.object({
  revision: z.string().min(1),
  execution: z.enum(['serial', 'core-pinned', 'worker-process']),
  clockMHz: count.nullable(),
  samples: z.array(blobsSample),
});

export type BlobsSample = z.infer<typeof blobsSample>;
export type BlobsBench = z.infer<typeof blobsBench>;

const deviceSteps = z.object({
  emulated: z.boolean(),
  firstKey: count.nullable(),
  diagnosticFirstFrameMs: measurement.nullable(),
  playerFirstFrameMs: measurement.nullable(),
  presenters,
  buttons: z.array(button),
  lid,
  audio,
  cpu,
  signMs,
  parseMs,
  blobs: blobsBench.nullable(),
});

export type BringupSteps = z.infer<typeof deviceSteps> & {
  at?: string;
  memAvailableDuringBenchKb: number | null;
};

export function initialSteps(emulated: boolean): BringupSteps {
  const blankPresenter = (): PresenterResult => ({
    available: false,
    orientationOk: null,
    rotate180: null,
    size: null,
    frames: [],
  });
  return {
    emulated,
    firstKey: null,
    diagnosticFirstFrameMs: null,
    playerFirstFrameMs: null,
    memAvailableDuringBenchKb: null,
    presenters: { fbdev: blankPresenter(), sdl2: blankPresenter() },
    buttons: Object.entries(buttonCodes).map(([target, expected]) => ({
      target,
      label: buttonLabels[target] ?? target.toUpperCase(),
      expected,
      got: [],
      match: false,
    })),
    lid: {
      sensor: false,
      closedMs: null,
      ticksWhileClosed: null,
      powerKeySeen: false,
      timeline: [],
      wallGapMs: null,
    },
    audio: { sink: null, heard: null },
    cpu: { clockMHz: null, msPerTick: null, workUnits: null, msPerWorkUnit: null },
    signMs: { p50: null, max: null },
    parseMs: { host: null, player: null },
    blobs: null,
  };
}

const decision = z.object({ go: z.boolean(), reasons: z.array(z.string()) });
const reportData = deviceSteps.extend({
  v: z.literal(1),
  at: timestamp,
  app: z.literal(app),
  firmware: z.object({ name: text, version: text, miyooVersion: text }),
  kernel: text,
  model: text,
  fb: z.object({
    mode: text,
    bpp: count.nullable(),
    stride: count.nullable(),
    yresVirtual: count.nullable(),
  }),
  memory: z.object({
    memTotalKb: count.nullable(),
    memAvailableIdleKb: count.nullable(),
    memAvailableDuringBenchKb: count.nullable(),
  }),
  audio: audio.extend({ padsp: text }),
  net: z.object({
    wlan0: z.boolean().nullable(),
    ip: text,
    curl: text,
    tlsGithub: text,
    tlsOgm: text,
    tlsGithubSeconds: measurement.nullable(),
    tlsOgmSeconds: measurement.nullable(),
    tlsGithubExit: count.nullable(),
    tlsOgmExit: count.nullable(),
    clockYear: count.nullable(),
    clockReset: z.boolean().nullable(),
  }),
});

const reportSchema = reportData.extend({ verdict: decision, blobsVerdict: decision });
type ReportData = z.infer<typeof reportData>;
export type BringupReport = z.infer<typeof reportSchema>;

function checkButtons(buttons: readonly ButtonResult[]): string[] {
  const reasons: string[] = [];
  const owners = new Map<number, string[]>();
  for (const result of buttons) {
    for (const code of new Set(result.got)) {
      const targets = owners.get(code) ?? [];
      targets.push(result.target);
      owners.set(code, targets);
    }
  }

  for (const target of Object.keys(requiredButtonCodes)) {
    const row = buttons.find((entry) => entry.target === target);
    if (!row?.got.length) {
      reasons.push(`${target} not delivered`);
      continue;
    }

    const codes = [...new Set(row.got)];
    const [code] = codes;
    if (codes.length !== 1 || code === 0 || code === 116) {
      reasons.push(`${target} did not deliver one usable evdev code`);
    } else if (owners.get(code)?.length !== 1) {
      reasons.push(`${target} shares evdev code ${code}`);
    }
  }
  return reasons;
}

export function isGameClockMeasured(clockMHz: number | null): boolean {
  return clockMHz !== null && clockMHz > 0 && clockMHz <= maxGameClockMHz;
}

function bestFrame(
  report: Pick<ReportData, 'presenters'>,
  mode: FrameBench['mode'],
  purpose: 'verdict' | 'summary',
): FrameBench | undefined {
  return Object.values(report.presenters)
    .filter((presenter) => presenter.available && (purpose === 'summary' || presenter.orientationOk === true))
    .flatMap((presenter) => presenter.frames)
    .filter((frame) => frame.mode === mode && frame.clock === 'game')
    .filter((frame) => purpose === 'summary' || isGameClockMeasured(frame.clockMHz))
    .sort((a, b) => a.p95Ms - b.p95Ms)[0];
}

export function verdict(report: Pick<ReportData, 'emulated' | 'presenters' | 'memory' | 'buttons'>) {
  const reasons: string[] = [];
  const frame = bestFrame(report, '640x480', 'verdict');
  if (!frame) {
    reasons.push('640×480 needs an upright presenter timed at or below 1400 MHz');
  } else if (frame.p95Ms > maxFrameMs) {
    reasons.push(`frame p95 ${frame.p95Ms.toFixed(1)} ms > 33.3 ms`);
  }

  const memory = report.memory.memAvailableDuringBenchKb;
  if (memory === null || memory < minimumMemKb) {
    reasons.push(`available memory ${memory === null ? 'unmeasured' : `${memory} KB`}, need 65,536 KB`);
  }

  reasons.push(...checkButtons(report.buttons));
  if (!Object.values(report.presenters).some(({ available, orientationOk }) => available && orientationOk)) {
    reasons.push('no presenter verified upright');
  }
  if (report.emulated) reasons.push('emulated run requires device measurements');
  return { go: reasons.length === 0, reasons };
}

export function blobsVerdict(report: Pick<ReportData, 'blobs' | 'emulated' | 'presenters'>) {
  const reasons: string[] = [];
  const frame = bestFrame(report, '752x560', 'verdict');
  if (!frame) {
    reasons.push('752×560 needs an upright presenter timed at or below 1400 MHz');
  } else if (frame.p95Ms > maxFrameMs) {
    reasons.push(`752×560 p95 ${frame.p95Ms.toFixed(1)} ms > 33.3 ms`);
  }

  const bench = report.blobs;
  if (!bench) {
    reasons.push('Blobs spike measurements missing');
  } else {
    if (bench.execution !== 'worker-process') reasons.push('CPU worker timing unverified');
    if (!isGameClockMeasured(bench.clockMHz)) reasons.push('Blobs spike needs timing at or below 1400 MHz');
    let slowestRules = 0;
    for (const style of blobsStyles) {
      for (const level of [1, 2, 3]) {
        const sample = bench.samples.find((row) => row.style === style && row.level === level);
        const label = `${style} CPU ${level}`;
        if (!sample || sample.ticks === 0 || sample.stalled) {
          reasons.push(`${label} did not complete a measured match`);
          continue;
        }
        slowestRules = Math.max(slowestRules, sample.rulesMsPerTick);
        const { deadlineMisses, placementBudgetMs, search } = sample;
        if (deadlineMisses === null || placementBudgetMs === null || search.maxMs === null) {
          reasons.push(`${label} search or placement timing missing`);
        } else if (deadlineMisses > 0) {
          reasons.push(`${label} missed the placement window on ${deadlineMisses} of ${search.samples} searches`);
        }
      }
    }
    // At 30 fps each frame leaves enough time for two of the 60 Hz rules ticks.
    if (frame && frame.p95Ms <= maxFrameMs && frame.p95Ms + slowestRules * 2 > maxFrameMs) {
      reasons.push('752×560 frame p95 plus two rules ticks exceeds 33.3 ms');
    }
  }
  if (report.emulated) reasons.push('emulated run requires device measurements');
  return { go: reasons.length === 0, reasons };
}

function sections(raw: string): Map<string, string> {
  const result = new Map<string, string>();
  const parts = raw.split(/^### ([a-z_]+)\r?$/m);
  for (let index = 1; index + 1 < parts.length; index += 2) {
    result.set(parts[index], parts[index + 1].trim());
  }
  return result;
}

function field(raw: string | undefined, key: string): string | null {
  const prefix = `${key}=`;
  const value = raw
    ?.split('\n')
    .find((line) => line.startsWith(prefix))
    ?.slice(prefix.length)
    .trim();
  if (!value || value === 'null' || value === 'unavailable') return null;
  return value;
}

function parseNumber(value: string | null | undefined): number | null {
  if (!value || !/^\d+(?:\.\d+)?$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function buildReport(sysTxt: string, steps: BringupSteps): BringupReport {
  const probes = sections(sysTxt);
  const { at, memAvailableDuringBenchKb, ...results } = steps;
  const fw = probes.get('firmware');
  const fb = probes.get('fb');
  const memory = probes.get('meminfo_idle');
  const wifi = probes.get('wifi');
  const tls = probes.get('tls');
  const clockYear = parseNumber(probes.get('date')?.match(/^(\d{4})-\d\d-\d\dT/)?.[1]);
  const model = probes
    .get('cpuinfo')
    ?.match(/^(?:Hardware|Model)\s*:\s*(.+)$/m)?.[1]
    ?.trim();
  const [tlsGithub, githubTime] = field(tls, 'github')?.split(/\s+/) ?? [];
  const [tlsOgm, ogmTime] = field(tls, 'ogm')?.split(/\s+/) ?? [];
  const wlan0 = field(wifi, 'wlan0');

  const report: ReportData = {
    ...results,
    v: 1,
    at: at ?? new Date().toISOString(),
    app,
    firmware: {
      name: field(fw, 'name'),
      version: field(fw, 'version'),
      miyooVersion: field(probes.get('fw'), 'miyoo_version'),
    },
    kernel: probes.get('uname')?.split('\n')[0] || null,
    model: field(fw, 'model') ?? (model || null),
    fb: {
      mode: (field(fb, 'size') ?? field(fb, 'mode') ?? field(fb, 'modes'))?.match(/\d+x\d+/)?.[0] ?? null,
      bpp: parseNumber(field(fb, 'bits_per_pixel')),
      stride: parseNumber(field(fb, 'stride')),
      yresVirtual: parseNumber(field(fb, 'virtual_size')?.split(',')[1]),
    },
    memory: {
      memTotalKb: parseNumber(memory?.match(/^MemTotal:\s*(\d+)/m)?.[1]),
      memAvailableIdleKb: parseNumber(memory?.match(/^MemAvailable:\s*(\d+)/m)?.[1]),
      memAvailableDuringBenchKb,
    },
    buttons: results.buttons.map((row) => ({
      ...row,
      match: row.got.length > 0 && row.got.every((code) => code === row.expected),
    })),
    audio: {
      ...results.audio,
      sink: results.audio.sink ?? field(probes.get('audio'), 'sink'),
      padsp: field(probes.get('audio'), 'padsp'),
    },
    net: {
      wlan0: wlan0 === null ? null : wlan0 === '1',
      ip: field(wifi, 'ip'),
      curl: probes.get('curl')?.match(/^curl\s+[^\n]+/m)?.[0] ?? null,
      tlsGithub: tlsGithub ?? null,
      tlsOgm: tlsOgm ?? null,
      tlsGithubSeconds: parseNumber(githubTime),
      tlsOgmSeconds: parseNumber(ogmTime),
      tlsGithubExit: parseNumber(field(tls, 'github_exit')),
      tlsOgmExit: parseNumber(field(tls, 'ogm_exit')),
      clockYear,
      clockReset: clockYear === null ? null : clockYear < 2024,
    },
  };
  return { ...report, verdict: verdict(report), blobsVerdict: blobsVerdict(report) };
}

export function checkReport(value: unknown): BringupReport {
  const report = reportSchema.parse(value);
  const seen = new Set<string>();
  for (const { target, expected, got, match } of report.buttons) {
    if (!Object.hasOwn(buttonCodes, target) || seen.has(target) || expected !== buttonCodes[target]) {
      throw new Error(`Invalid or duplicate button target ${target}`);
    }
    seen.add(target);
    if (match !== (got.length > 0 && got.every((code) => code === expected))) {
      throw new Error(`Button match does not agree with the codes for ${target}`);
    }
  }
  if (seen.size !== Object.keys(buttonCodes).length) throw new Error('Report is missing button targets');
  for (const result of Object.values(report.presenters)) {
    const passes = new Set<string>();
    for (const frame of result.frames) {
      const key = `${frame.mode}/${frame.clock}`;
      if (!result.available || frame.p50Ms > frame.p95Ms || frame.fps <= 0 || passes.has(key)) {
        throw new Error(`Invalid frame measurement for ${key}`);
      }
      passes.add(key);
    }
  }
  const samples = new Set<string>();
  for (const sample of report.blobs?.samples ?? []) {
    const key = `${sample.style}/${sample.level}`;
    const { samples: searches, p50Ms, p90Ms, maxMs } = sample.search;
    const ordered = p50Ms !== null && p90Ms !== null && maxMs !== null && p50Ms <= p90Ms && p90Ms <= maxMs;
    const empty = p50Ms === null && p90Ms === null && maxMs === null;
    if (
      samples.has(key) ||
      !(searches === 0 ? empty : ordered) ||
      (sample.deadlineMisses !== null && sample.deadlineMisses > searches)
    ) {
      throw new Error(`Invalid Blobs measurement for ${key}`);
    }
    samples.add(key);
  }
  if (JSON.stringify(report.verdict) !== JSON.stringify(verdict(report))) {
    throw new Error('Report verdict does not match the measurements');
  }
  if (JSON.stringify(report.blobsVerdict) !== JSON.stringify(blobsVerdict(report))) {
    throw new Error('Blobs verdict does not match the measurements');
  }
  return report;
}

export function reportStem(report: Pick<BringupReport, 'at'>): string {
  const [date, time] = report.at.slice(0, 19).split('T');
  return `report-${date.replace(/-/g, '')}-${time.replace(/:/g, '')}`;
}

export function summarizeReport(report: BringupReport): string {
  const centred = bestFrame(report, '640x480', 'summary');
  const native = bestFrame(report, '752x560', 'summary');
  const timed = (value: number | null | undefined, digits: number) => value?.toFixed(digits) ?? 'unmeasured';
  return [
    report.verdict.go ? 'GO · 320×240 at 2×' : 'NO-GO · 320×240 at 2×',
    `640×480  ${timed(centred?.fps, 1)} fps  p95 ${timed(centred?.p95Ms, 1)} ms`,
    `752×560  ${timed(native?.fps, 1)} fps  p95 ${timed(native?.p95Ms, 1)} ms`,
    `Free RAM  ${report.memory.memAvailableDuringBenchKb ?? 'unmeasured'} KB`,
    `QuickJS  ${timed(report.cpu.msPerTick, 2)} ms per tick`,
    `Work unit  ${timed(report.cpu.msPerWorkUnit, 6)} ms`,
    `Bring-up first frame  ${timed(report.diagnosticFirstFrameMs, 1)} ms`,
    `Player first present  ${timed(report.playerFirstFrameMs, 1)} ms`,
    ...report.verdict.reasons,
    report.blobsVerdict.go ? 'Blobs GO' : 'Blobs NO-GO',
    ...report.blobsVerdict.reasons,
  ].join('\n');
}

function runCheckCommand(): void {
  const [flag, file, extra] = process.argv.slice(2);
  if (flag !== '--check' || !file || extra) {
    console.error('Usage: node report.ts --check <report.json>');
    process.exitCode = 2;
    return;
  }
  try {
    // Keep this Node-only read out of the device bundle’s dependency graph.
    const { readFileSync } = process.getBuiltinModule('node:fs') as typeof import('node:fs');
    const report = checkReport(JSON.parse(readFileSync(file, 'utf8')));
    console.log(summarizeReport(report));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

if (typeof process !== 'undefined' && import.meta.main) runCheckCommand();
