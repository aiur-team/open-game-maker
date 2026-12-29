import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { BUILD_LINK } from './published-play-link.ts';

type Rect = { x: number; y: number; w: number; h: number };
type Score = { ssim: number; meanColour: number; pass: boolean };
interface Frame {
  width: number;
  height: number;
  image?: Score;
  parts?: Record<string, { pass: boolean; delta?: Rect; image?: Score; error?: string }>;
  pass: boolean;
  sheet?: string;
}
/** The subset of `gm design parity`'s parity.json (version 1) the gate reads. */
export interface ParityReport {
  version: number;
  game: string;
  screen: string;
  build: string | null;
  buildVerified?: boolean;
  errors?: string[];
  frames: Frame[];
  pass: boolean;
}
export interface GateScreen {
  game: string;
  name: string;
  target?: string;
  source?: string;
}

export type ParityVerdict =
  | { kind: 'skip' }
  | { kind: 'pass'; sheets: string[] }
  | { kind: 'advise'; reason: string; sheets?: string[] }
  | { kind: 'design'; screen: GateScreen };

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value : undefined);

/** Screens recorded in the games checkout's review decisions, across every game. */
export function decisionScreens(checkout: string): GateScreen[] {
  const games = join(checkout, 'games');
  if (!existsSync(games)) return [];
  return readdirSync(games).flatMap((game) => {
    const file = join(games, game, 'review', 'decisions.json');
    if (!existsSync(file)) return [];
    let parsed: { screens?: Record<string, { target?: unknown; source?: unknown }> };
    try {
      parsed = JSON.parse(readFileSync(file, 'utf8')) as typeof parsed;
    } catch {
      console.error(`PARITY-GATE unreadable ${file}`);
      return [];
    }
    return Object.entries(parsed.screens ?? {}).map(([name, entry]) => ({
      game,
      name,
      ...(text(entry?.target) ? { target: entry.target as string } : {}),
      ...(text(entry?.source) ? { source: entry.source as string } : {}),
    }));
  });
}

/** A screen belongs to a ticket when its approved target or design source sits in that ticket's review folder. */
export function ticketScreens(screens: GateScreen[], ticket: number): GateScreen[] {
  const folder = new RegExp(`(?:^|/)${ticket}/`);
  return screens.filter((screen) => [screen.target, screen.source].some((path) => !!path && folder.test(path)));
}

function deltas(report: ParityReport): string {
  const found = report.frames.flatMap((frame) => {
    const size = `${frame.width}x${frame.height}`;
    const parts = Object.entries(frame.parts ?? {})
      .filter(([, part]) => !part.pass)
      .map(([name, part]) =>
        part.error
          ? `${size} ${name}: ${part.error}`
          : `${size} ${name}: ${part.delta ? `off x${part.delta.x} y${part.delta.y} w${part.delta.w} h${part.delta.h} px` : 'missing'}${part.image ? `, ssim ${part.image.ssim.toFixed(3)}, colour ${part.image.meanColour.toFixed(1)}` : ''}`,
      );
    const image =
      frame.image && !frame.image.pass
        ? [`${size} frame: ssim ${frame.image.ssim.toFixed(3)}, colour ${frame.image.meanColour.toFixed(1)}`]
        : [];
    return [...image, ...parts];
  });
  if (!found.length && report.errors?.length) found.push(...report.errors.map(String));
  if (!found.length) return 'parity report fails (taken on uncommitted or changed design files)';
  return found.slice(0, 8).join('; ') + (found.length > 8 ? `; ${found.length - 8} more` : '');
}

/**
 * Judge a game UI round's parity report. Only a round with an approved mock or design source is read
 * (Kevin 2026-12-05); every other card passes untouched without reading anything. A report never holds a card back
 * (Kevin 2026-12-08, "Advise only"); only a screen with no design source goes back for the design pass.
 */
export function parityVerdict(input: Parameters<typeof verdict>[0]): ParityVerdict {
  let result: ParityVerdict;
  try {
    result = verdict(input);
  } catch {
    // A worker-written report with the wrong shape is advice about its own card, never an aborted page build.
    result = { kind: 'advise', reason: 'parity report is incomplete' };
  }
  if (result.kind !== 'advise') return result;
  return { ...result, reason: result.reason.replace(/\p{Cc}+/gu, ' ').slice(0, 600) };
}

const passed = (frame: Frame) =>
  frame.pass === true &&
  frame.image?.pass !== false &&
  !!frame.parts &&
  Object.keys(frame.parts).length > 0 &&
  Object.values(frame.parts).every((part) => part.pass === true);

function verdict(input: {
  labels: readonly string[];
  ticket: number;
  reportPath?: string;
  play?: string;
  screens: () => GateScreen[];
  permitted: (path: string) => boolean;
}): ParityVerdict {
  const { labels } = input;
  const ui = labels.includes('role:ui'),
    design = labels.includes('role:design'),
    approved = labels.includes('design:approved');
  if (!ui && !design) return { kind: 'skip' };
  // A design pass round shows the design itself; a UI ticket filed back for the design pass stays gated.
  if (!ui && !approved) return { kind: 'skip' };
  let report: ParityReport | undefined;
  let unreadable: string | undefined;
  if (input.reportPath) {
    const path = existsSync(input.reportPath) ? realpathSync(input.reportPath) : undefined;
    if (!path || !input.permitted(path)) unreadable = 'parity report is missing or outside the media roots';
    else {
      try {
        report = JSON.parse(readFileSync(path, 'utf8')) as ParityReport;
      } catch {
        unreadable = 'parity report is not valid JSON';
      }
    }
  }
  const owned = ticketScreens(input.screens(), input.ticket);
  if (!input.reportPath && !(design && approved) && !owned.length) return { kind: 'skip' };
  /* Only a passing report may card a screen the checkout records no design source for; anything less holds it. */
  const sourceless = owned.length && !owned.some((screen) => screen.source) ? owned[0] : undefined;
  const advise = (reason: string, sheets?: string[]): ParityVerdict =>
    sourceless ? { kind: 'design', screen: sourceless } : { kind: 'advise', reason, ...(sheets ? { sheets } : {}) };
  if (!report) return advise(unreadable ?? 'no parity report');
  if (owned.length && !owned.some((screen) => screen.game === report.game && screen.name === report.screen))
    return advise(`parity report is for ${report.game}/${report.screen}, not this ticket's screen`);
  if (report.version !== 1 || !Array.isArray(report.frames) || !report.frames.length)
    return advise('parity report is incomplete');
  if (!report.build) return advise('parity report is not for a published build');
  if (input.play && BUILD_LINK.test(new URL(input.play).pathname))
    return advise('the round plays a short link, which does not say its build: give the link with ?build=');
  const playBuild = input.play ? new URL(input.play).searchParams.get('build') : null;
  if (playBuild && playBuild !== report.build)
    return advise(`parity report is for build ${report.build}, the round plays ${playBuild}`);
  const sheets = report.frames.flatMap((frame) =>
    frame.sheet ? [join(dirname(realpathSync(input.reportPath!)), frame.sheet)] : [],
  );
  if (
    report.pass !== true ||
    report.buildVerified !== true ||
    (report.errors?.length ?? 0) > 0 ||
    !report.frames.every(passed)
  )
    return advise(deltas(report), sheets);
  if (sheets.length !== report.frames.length) return advise('parity sheet is missing');
  return { kind: 'pass', sheets };
}
