import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { isAbsolute, relative, resolve } from 'node:path';
import { profile, type Box, type Shape } from './profile.js';
import { sha256, type Scope } from './scope.js';
import { reviewScreens, SCREEN, sheetPath } from './screens.js';

type Result = { screen: string; path: string; status: 'pass' | 'fail' | 'warning'; detail: string };
const MANIFEST = 'design/look-profiles.json';

/** Profile declarations are optional for games without controls to measure. Invalid declarations fail closed. */
export async function profileChecks(
  game: string,
  root: string,
  scope?: Scope,
  replayedScreens: ReadonlySet<string> = new Set(),
): Promise<Result[]> {
  const file = resolve(game, MANIFEST);
  if (!existsSync(file)) return [];
  const path = relative(root, file).replaceAll('\\', '/');
  try {
    const entries: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (!Array.isArray(entries) || entries.length === 0) throw new Error('expected a non-empty array');
    return await Promise.all(
      entries.map(async (entry: unknown) => {
        const screen =
          entry && typeof entry === 'object' && typeof (entry as Record<string, unknown>).screen === 'string'
            ? String((entry as Record<string, unknown>).screen)
            : '';
        try {
          if (!entry || typeof entry !== 'object') throw new Error('invalid profile');
          const e = entry as Record<string, unknown>;
          if (e.retired === true) {
            if (
              !SCREEN.test(screen) ||
              !Array.isArray(e.refBox) ||
              e.refBox.length !== 4 ||
              e.refBox.some((n) => typeof n !== 'number' || !Number.isFinite(n)) ||
              typeof e.reason !== 'string' ||
              !e.reason.trim()
            )
              throw new Error('retired profile needs its screen, reference box and reason');
            return {
              screen,
              path,
              status: 'warning' as const,
              detail: `${screen}: retired control profile: ${e.reason}`,
            };
          }
          if (typeof e.screen !== 'string' || !SCREEN.test(e.screen) || (e.shape !== 'circle' && e.shape !== 'capsule'))
            throw new Error('invalid screen or shape');
          const image = (value: unknown) => {
            if (typeof value !== 'string' || isAbsolute(value)) throw new Error('invalid image path');
            const resolved = resolve(game, value),
              rel = relative(game, resolved);
            if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('image path escapes game');
            return resolved;
          };
          const box = (value: unknown): Box => {
            if (
              !Array.isArray(value) ||
              value.length !== 4 ||
              value.some((n: unknown) => typeof n !== 'number' || !Number.isFinite(n))
            )
              throw new Error('box must be [x,y,w,h]');
            return { x: value[0], y: value[1], w: value[2], h: value[3] };
          };
          const reference = image(e.reference),
            render = image(e.render);
          const refBox = box(e.refBox),
            candBox = box(e.candBox);
          const approved = reviewScreens(game).find((screen) => screen.name === e.screen);
          if (approved?.pending)
            return {
              screen: e.screen,
              path,
              status: 'warning' as const,
              detail: `${e.screen}: control profile pending an approved target`,
            };
          if (!approved?.target || resolve(game, approved.target) !== reference)
            throw new Error('reference is not the approved target');
          const sheet = resolve(game, sheetPath(e.screen));
          let referenceInput: string | Buffer = reference,
            renderInput: string | Buffer = render;
          if (existsSync(sheet) && existsSync(`${sheet}.json`) && existsSync(reference) && existsSync(render)) {
            const provenance = JSON.parse(readFileSync(`${sheet}.json`, 'utf8')) as Record<string, unknown>;
            const hash = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
            if (
              provenance.sheet !== hash(sheet) ||
              provenance.target !== hash(reference) ||
              provenance.still !== hash(render)
            )
              throw new Error('profile images do not match the current screen sheet');
          } else {
            const entry = scope?.screens[e.screen];
            const renderPath = relative(root, render).replaceAll('\\', '/');
            const still = entry?.stills.find(
              (item) => item.path === renderPath && sha256(Buffer.from(item.image, 'base64')) === entry.sheetStill,
            );
            if (
              !replayedScreens.has(e.screen) ||
              !entry ||
              !still ||
              entry.target !== e.reference ||
              sha256(Buffer.from(entry.targetImage, 'base64')) !== entry.targetHash
            )
              throw new Error('profile images do not match recorded scope evidence');
            referenceInput = Buffer.from(entry.targetImage, 'base64');
            renderInput = Buffer.from(still.image, 'base64');
          }
          const result = await profile(referenceInput, renderInput, e.shape as Shape, refBox, candBox);
          return {
            screen: e.screen,
            path,
            status: result.ok ? ('pass' as const) : ('fail' as const),
            detail: result.measurable
              ? `${e.screen}: rim correlation ${result.rimCorrelation.toFixed(3)}, modulation gap ${result.modulationGap.toFixed(3)}`
              : `${e.screen}: reference rim is unmeasurable (no angular variation)`,
          };
        } catch (error) {
          return {
            screen: SCREEN.test(screen) ? screen : '',
            path,
            status: 'fail' as const,
            detail: `invalid profile: ${error instanceof Error ? error.message : String(error)}`,
          };
        }
      }),
    );
  } catch (error) {
    return [
      {
        screen: '',
        path,
        status: 'fail',
        detail: `invalid profile: ${error instanceof Error ? error.message : String(error)}`,
      },
    ];
  }
}
