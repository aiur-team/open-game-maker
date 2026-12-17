import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

import type { GateResult, RunL0Options } from '@ogm/gm-verify';

import { EXIT, UsageError, type GmCommand, type GmContext } from '../../command.js';
import { command as assetsCommand } from './assets.js';
import { command as lookCommand } from '../look/check.js';
import { gameDir, hasRootGame, rethrowAmbiguousGame, workspaceRoot } from '../../outbox.js';
import { checkLoading } from '../../loading-check.js';
import { checkDescription } from '../../description-check.js';
import { checkControls } from '../../controls-check.js';
import { checkPixelScale, fractionalSetScale } from '../../pixel-scale-check.js';
import { findControlsGame } from '../../controls-manifest.js';
import { checkImageSlots } from '../../image-slots-check.js';
import { checkPlayArea } from '../../play-area-check.js';
import { withApprovedState } from '../../approved-state-check.js';
import { findPlayAreaGame } from '../../play-area-config.js';
import { checkPrReview } from '../../pr-review-check.js';
import {
  entriesForTicket,
  inventoryFile,
  inventoryGameSlug,
  readInventory,
  withSharedEntries,
} from '../../decision-inventory.js';
import { reviewScreens } from '../../look/screens.js';
import { recipeSchema } from '../../sprite-forge.js';
import {
  checkInstalledPreferenceSections,
  checkPreferenceBundle,
  checkPromptPreferenceSection,
  checkPreferenceSection,
  readPreferences,
  validatePreferences,
} from '../../preferences.js';
import {
  bundledPreferences,
  fallbackSkill,
  bundledSkill,
  preferencePrompt,
  preferenceSkill,
  preferencesDirectory,
} from '../prefs/list.js';

function ticketLabels(body: string): Set<string> {
  return new Set(
    [...body.matchAll(/(?:^|\s)(lane:[a-z-]+|phase:[a-z-]+|design:[a-z0-9-]+)(?=\s|$)/gim)].map((match) =>
      match[1]!.toLowerCase(),
    ),
  );
}

type MockRecord = { kind?: unknown; refs?: unknown; out?: unknown; file?: unknown; prompt?: unknown };

function mockRecord(path: string, cwd: string): MockRecord | null {
  if (!path.endsWith('.json')) return null;
  try {
    const value = JSON.parse(readFileSync(join(cwd, path), 'utf8')) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value) && (value as MockRecord).kind === 'image'
      ? (value as MockRecord)
      : null;
  } catch {
    return null;
  }
}

function mockReferenceProblems(changed: string[], cwd: string, designs: string[] = []): string[] {
  const records = changed.flatMap((path) => {
    const record = mockRecord(path, cwd);
    return record ? [{ path, record }] : [];
  });
  const images = changed.filter((path) => /\.(?:png|jpe?g|webp)$/i.test(path));
  const problems: string[] = [];
  if (images.length > 0 && records.length === 0)
    problems.push('phase:mock images need a changed request-mock image record with pack refs');

  const recordedImages = new Set<string>();
  for (const { path, record } of records) {
    const refs = Array.isArray(record.refs)
      ? [...new Set(record.refs.filter((ref): ref is string => typeof ref === 'string' && ref.length > 0))]
      : [];
    const packRefs = refs.filter((ref) => /^assets-local\/(?:packs|sets)\//.test(ref));
    const isLogoRef = (ref: string) => /(?:^|\/)(?:logo\/|[^/]*logo[^/]*\.(?:png|jpe?g|webp)$)/i.test(ref);
    const logoRef = refs.some(isLogoRef);
    const logoScreen =
      typeof record.prompt === 'string' && /\b(title|loading|end(?: screen)?|thumbnail)\b/i.test(record.prompt);
    const logoWithReferences = logoRef && logoScreen && packRefs.length > 0;
    if (packRefs.length < 2 && !(refs.length === 1 && logoRef && logoScreen) && !logoWithReferences)
      problems.push(
        `${path} needs at least two assets-local/packs or assets-local/sets refs (or the game logo for a title/loading/end/thumbnail mock)`,
      );
    for (const design of designs)
      if (!refs.some((ref) => ref.split('/').includes(design)))
        problems.push(
          `${path} needs a design:${design} reference (an artboard or component still under a ${design}/ folder), or skip the mock and prototype from the approved components (core #1485)`,
        );

    if (typeof record.out !== 'string' || typeof record.file !== 'string') {
      problems.push(`${path} does not identify its generated image`);
      continue;
    }
    const imagePath = join(record.out, record.file).replaceAll('\\', '/');
    recordedImages.add(imagePath);
    if (!images.includes(imagePath)) problems.push(`${path} has no generated image attached at ${imagePath}`);
  }
  for (const image of images)
    if (!recordedImages.has(image)) problems.push(`${image} has no matching request-mock image record`);
  return problems;
}

function ticketGate(cwd: string, body: string, base: string, lane?: string, phase?: string): string[] {
  const labels = ticketLabels(body);
  if (lane) labels.add(`lane:${lane}`);
  if (phase) labels.add(`phase:${phase}`);
  if (!labels.has('lane:creative') && !labels.has('lane:clone')) return [];
  const problems: string[] = [];
  let changed: string[];
  try {
    changed = execFileSync('git', ['diff', '--name-only', `${base}...HEAD`], { cwd, encoding: 'utf8' })
      .split('\n')
      .filter(Boolean);
  } catch {
    return [`cannot compare ticket changes with base ${base}`];
  }
  const effectiveLabels = new Set(labels);
  if (effectiveLabels.has('lane:creative') && effectiveLabels.has('phase:mock')) {
    const source = changed.filter((path) => /^(?:games\/[^/]+\/src|src)\//.test(path));
    if (source.length) problems.push(`phase:mock may not change game source: ${source.join(', ')}`);
    const designs = [...effectiveLabels].filter((label) => label.startsWith('design:')).map((label) => label.slice(7));
    problems.push(...mockReferenceProblems(changed, cwd, designs));
  }
  if (effectiveLabels.has('lane:creative') && effectiveLabels.has('phase:prototype')) {
    const source = changed.filter((path) => /^(?:games\/[^/]+\/src|src)\//.test(path));
    if (source.length) problems.push(`phase:prototype may not change game source: ${source.join(', ')}`);
  }
  if (
    effectiveLabels.has('lane:creative') &&
    (effectiveLabels.has('phase:prototype') || effectiveLabels.has('phase:build'))
  ) {
    const ticketNumber = /\b(?:closes|refs|fixes|resolves)\s+#(\d+)/i.exec(body)?.[1];
    let game = cwd;
    let root = cwd;
    try {
      root = workspaceRoot(cwd);
      game = gameDir(cwd, root);
    } catch (error) {
      rethrowAmbiguousGame(error);
      // The ticket gate can run in a bare worktree fixture without a manifest.
    }
    const slug = inventoryGameSlug(root, game);
    const rootGame = game === root;
    const inventory = inventoryFile(root, slug, rootGame);
    const requiredApprovalPhase = effectiveLabels.has('phase:build') ? 'prototype' : 'mock';
    const phaseRank = ['mock', 'prototype', 'build', 'polish'];
    const hasApprovalPhase = (phase: unknown) => {
      if (typeof phase !== 'string') return false;
      const phaseIndex = phaseRank.indexOf(phase);
      return phaseIndex >= 0 && phaseIndex >= phaseRank.indexOf(requiredApprovalPhase);
    };
    let hasApprovedScreen = false;
    try {
      hasApprovedScreen = reviewScreens(game).some(
        (screen) => typeof screen.target === 'string' && hasApprovalPhase(screen.phase),
      );
    } catch {
      // A missing review deck has no approved screen targets.
    }
    let hasTicketDecision = false;
    if (ticketNumber) {
      try {
        const decisions = withSharedEntries(root, slug, readInventory(inventory), rootGame);
        hasTicketDecision = entriesForTicket(decisions, ticketNumber).some(
          (decision) =>
            decision.status === 'answered' &&
            typeof decision.answer === 'string' &&
            hasApprovalPhase(decision.phase) &&
            decision.options.length > 0 &&
            decision.options.every((option) => typeof option.media === 'string' && option.media.length > 0),
        );
      } catch {
        hasTicketDecision = false;
      }
    }
    const recorded = hasApprovedScreen || hasTicketDecision;
    if (!recorded)
      problems.push(
        `lane:creative ${effectiveLabels.has('phase:build') ? 'phase:build needs an approved prototype' : 'phase:prototype needs an approved mock'} recorded in ${relative(root, join(game, 'review/decisions.json'))} or ${relative(root, inventory)}`,
      );
  }
  if (effectiveLabels.has('lane:clone')) {
    const recipeFiles = changed.filter((path) => path.endsWith('/recipe.json') || path === 'recipe.json');
    if (!recipeFiles.length) problems.push('lane:clone requires a recipe.json in the PR');
    for (const path of recipeFiles) {
      try {
        const value: unknown = JSON.parse(readFileSync(join(cwd, path), 'utf8'));
        const parsed = recipeSchema.safeParse(value);
        if (!parsed.success) {
          problems.push(`${path} is not a valid sprite-forge recipe`);
          continue;
        }
        const recipe = parsed.data;
        const outputPath = join(dirname(path), recipe.output).replaceAll('\\', '/');
        if (!changed.includes(outputPath) || !existsSync(join(cwd, outputPath)))
          problems.push(`${path} has no generated sprite attached at ${outputPath}`);
        if (!recipe.approved_by_creator) problems.push(`${path} has no creator approval`);
        const roundPrefix = path.slice(0, -'recipe.json'.length);
        const originalPrefix = `${roundPrefix}originals/`;
        const attachedOriginals = changed.filter(
          (candidate) => candidate.startsWith(originalPrefix) && /\.(?:png|jpe?g|webp)$/i.test(candidate),
        );
        if (attachedOriginals.length === 0)
          problems.push(`${path} has no original media attached under ${originalPrefix}`);
        if (Object.keys(recipe.scores).length === 0) problems.push(`${path} has no gm-sprite-forge gate scores`);
        if (
          !recipe.gate_results ||
          Object.keys(recipe.gate_results).length === 0 ||
          Object.values(recipe.gate_results).some((result) => result.pass !== true)
        )
          problems.push(`${path} has missing or failing gm-sprite-forge gate results`);
      } catch {
        problems.push(`${path} is not readable JSON`);
      }
    }
  }
  return problems;
}

export function printGate(ctx: GmContext, result: GateResult): number {
  if (ctx.json) ctx.out(JSON.stringify(result));
  else {
    for (const check of result.checks.filter((item) => !item.ok)) {
      const location = check.file
        ? `${check.file}${check.line === undefined ? '' : `:${check.line}`} `
        : `${check.id} `;
      ctx.err(`${location}${check.detail ?? 'failed'}`);
    }
  }
  return result.ok ? EXIT.ok : EXIT.failed;
}

export function checkGameLocation(cwd: string): { checkDir: string; game: string; standalone: boolean } {
  try {
    const root = workspaceRoot(cwd, {});
    const game = gameDir(cwd, root);
    const standalone = game === root && existsSync(join(root, 'package.json')) && hasRootGame(root);
    return { checkDir: standalone ? root : cwd, game, standalone };
  } catch (error) {
    rethrowAmbiguousGame(error);
    let dir = resolve(cwd);
    while (true) {
      let hasGit: boolean;
      try {
        const dotGit = join(dir, '.git');
        // A sandbox can mount an empty .git placeholder above a directory with no repository.
        hasGit = !lstatSync(dotGit).isDirectory() || readdirSync(dotGit).length > 0;
      } catch (inspection) {
        if ((inspection as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        hasGit = false;
      }
      if (hasGit) throw error;
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return { checkDir: cwd, game: cwd, standalone: false };
}

export async function runSelected(ctx: GmContext, checks: RunL0Options): Promise<number> {
  const { checkDir } = checkGameLocation(ctx.cwd);
  const verify = await import('@ogm/gm-verify');
  return printGate(ctx, verify.runL0(checkDir, checks));
}

export const command: GmCommand = {
  name: 'check',
  summary: 'run deterministic static, hook, and asset gates',
  usage:
    '[--body <file>] [--base <ref>] [--work-bundle <file>] [--pr <number>] [--lane <creative|clone>] [--phase <mock|prototype|build|polish>] [--json]',
  example: 'check',
  flags: {
    body: { type: 'string', help: 'pull request body markdown for ticket PR gates' },
    base: { type: 'string', help: 'base ref for changed-file detection (default origin/main)' },
    lane: { type: 'string', help: 'ticket lane for ticket PR gates: creative or clone' },
    phase: { type: 'string', help: 'current look rung: mock, prototype, build, or polish' },
    'work-bundle': { type: 'string', help: 'JSON from gm work search, for same-feature PR overlap detection' },
    pr: { type: 'number', help: 'current PR number (excluded from overlap detection)' },
  },
  async run(ctx, args, flags) {
    if (args.length > 0) throw new UsageError(`unexpected argument ${args[0]}`, 'gm help check');
    if (flags['work-bundle'] !== undefined && typeof flags.body !== 'string')
      throw new UsageError('--work-bundle requires --body', 'gm help check');
    if (
      flags.pr !== undefined &&
      (typeof flags['work-bundle'] !== 'string' || !Number.isInteger(flags.pr) || (flags.pr as number) < 1)
    )
      throw new UsageError('--pr requires --work-bundle and a positive PR number', 'gm help check');
    const phase = flags.phase as string | undefined;
    if (phase !== undefined && !['mock', 'prototype', 'build', 'polish'].includes(phase))
      throw new UsageError(`invalid look phase "${phase}"`, 'use --phase mock|prototype|build|polish');
    const lane = flags.lane as string | undefined;
    if (lane !== undefined && !['creative', 'clone'].includes(lane))
      throw new UsageError(`invalid ticket lane "${lane}"`, 'use --lane creative|clone');
    const { checkDir, game, standalone } = checkGameLocation(ctx.cwd);
    const verify = await import('@ogm/gm-verify');
    const gate = await withApprovedState(ctx, game, verify.runL0(checkDir), flags.base as string | undefined);

    const out: string[] = [];
    const err: string[] = [];
    const assetCode = await assetsCommand.run(
      { ...ctx, cwd: checkDir, out: (line) => out.push(line), err: (line) => err.push(line) },
      [],
      {},
    );
    let lookCode: number = EXIT.ok;
    let lookReport: unknown;
    let loadingErrors: string[] = [];
    let controlErrors: string[] = [];
    let pixelScaleErrors: string[] = [];
    let imageErrors: string[] = [];
    let descriptionErrors: string[] = [];
    let playArea: Awaited<ReturnType<typeof checkPlayArea>> | undefined;
    const preferenceEntries = readPreferences(preferencesDirectory);
    const preferenceProblems = validatePreferences(preferenceEntries).errors;
    if (preferenceProblems.length === 0)
      preferenceProblems.push(
        ...checkPreferenceSection(preferenceEntries, preferenceSkill),
        ...checkPreferenceBundle(preferenceEntries, bundledPreferences, bundledSkill),
      );
    if (preferenceProblems.length === 0 && existsSync(preferencePrompt))
      preferenceProblems.push(...checkPromptPreferenceSection(preferenceEntries, preferencePrompt));
    if (preferenceProblems.length === 0 && existsSync(fallbackSkill))
      preferenceProblems.push(
        ...checkPreferenceSection(preferenceEntries, fallbackSkill).map(
          () => 'fallback gm-core preference section is stale',
        ),
      );
    let preferenceWarnings: string[] = [];
    if (!ctx.json) preferenceProblems.forEach(ctx.err);
    const prProblems =
      typeof flags.body === 'string'
        ? [
            ...checkPrReview(
              ctx.cwd,
              flags.body,
              typeof flags.base === 'string' ? flags.base : 'origin/main',
              typeof flags['work-bundle'] === 'string' ? flags['work-bundle'] : undefined,
              typeof flags.pr === 'number' ? flags.pr : undefined,
            ),
            ...ticketGate(
              checkDir,
              (() => {
                try {
                  return readFileSync(resolve(ctx.cwd, flags.body as string), 'utf8');
                } catch {
                  return '';
                }
              })(),
              typeof flags.base === 'string' ? flags.base : 'origin/main',
              lane,
              phase,
            ),
          ]
        : [];
    if (!ctx.json) prProblems.forEach(ctx.err);
    const playAreaGame = findPlayAreaGame(checkDir, game, standalone);
    const pixelScaleWarnings = fractionalSetScale(game);
    if (!ctx.json) pixelScaleWarnings.forEach((warning) => ctx.err(`warning: ${warning}`));
    if (preferenceProblems.length === 0)
      preferenceWarnings = checkInstalledPreferenceSections(preferenceEntries, ctx.cwd, Boolean(playAreaGame));
    if (!ctx.json)
      preferenceWarnings.forEach((warning) =>
        ctx.err(`warning: ${warning}${warning.startsWith('no installed') ? '' : '; update the CLI and skill pack'}`),
      );
    if (playAreaGame) {
      playArea = await checkPlayArea(ctx, playAreaGame, standalone);
      if (!ctx.json) playArea.output.forEach(playArea.ok ? ctx.out : ctx.err);
    }
    const controlsGame = findControlsGame(checkDir);
    if (controlsGame) {
      pixelScaleErrors = checkPixelScale(controlsGame);
      if (!ctx.json) pixelScaleErrors.forEach(ctx.err);
      controlErrors = checkControls(controlsGame);
      if (!ctx.json) controlErrors.forEach(ctx.err);
      if (
        !existsSync(join(game, 'gm.manifest.json')) &&
        (existsSync(join(controlsGame, 'src', 'manifest.ts')) || existsSync(join(controlsGame, 'src', 'game.ts')))
      ) {
        descriptionErrors = checkDescription(controlsGame);
        if (!ctx.json) descriptionErrors.forEach(ctx.err);
      }
    }
    if (existsSync(join(game, 'gm.manifest.json'))) {
      descriptionErrors = checkDescription(game);
      if (!ctx.json) descriptionErrors.forEach(ctx.err);
      loadingErrors = await checkLoading(game);
      imageErrors = await checkImageSlots(game);
      if (!ctx.json) loadingErrors.forEach(ctx.err);
      if (!ctx.json) imageErrors.forEach(ctx.err);
      const lookOut: string[] = [];
      lookCode = await lookCommand.run(
        { ...ctx, cwd: checkDir, json: true, fields: null, out: (line) => lookOut.push(line) },
        [],
        { changed: true, phase },
      );
      lookReport = JSON.parse(lookOut.join('\n'));
      if (!ctx.json) {
        const report = lookReport as {
          stills: { status: string; path: string; detail: string }[];
          inherited: { status: string; path: string; detail: string }[];
          profile?: string;
        };
        if (report.profile === 'unchecked')
          ctx.err('unchecked: no control profiles declared in design/look-profiles.json');
        for (const item of report.stills.filter((item) => item.status === 'warning'))
          ctx.err(`warning ${item.path}: ${item.detail}`);
        for (const item of report.stills.filter((item) => item.status !== 'pass'))
          if (item.status !== 'warning') ctx.err(`${item.status} ${item.path}: ${item.detail}`);
        if (report.inherited.length > 0) {
          ctx.err('inherited:');
          for (const item of report.inherited) ctx.err(`${item.status} ${item.path}: ${item.detail}`);
        }
      }
    }
    const ok =
      gate.ok &&
      assetCode === EXIT.ok &&
      lookCode === EXIT.ok &&
      controlErrors.length === 0 &&
      pixelScaleErrors.length === 0 &&
      loadingErrors.length === 0 &&
      imageErrors.length === 0 &&
      descriptionErrors.length === 0 &&
      playArea?.ok !== false &&
      prProblems.length === 0 &&
      preferenceProblems.length === 0;
    if (
      ctx.json &&
      (lookReport !== undefined ||
        playArea !== undefined ||
        controlErrors.length > 0 ||
        pixelScaleErrors.length > 0 ||
        pixelScaleWarnings.length > 0 ||
        descriptionErrors.length > 0 ||
        typeof flags.body === 'string' ||
        preferenceProblems.length > 0 ||
        preferenceWarnings.length > 0)
    )
      ctx.out(
        JSON.stringify({
          ...gate,
          ok,
          look: lookReport,
          controlErrors,
          pixelScaleErrors,
          pixelScaleWarnings,
          loadingErrors,
          preferenceProblems,
          preferenceWarnings,
          imageErrors,
          descriptionErrors,
          playArea,
          prototypeReview: typeof flags.body === 'string' ? { problems: prProblems } : undefined,
        }),
      );
    else printGate(ctx, { ...gate, ok, checks: gate.checks });
    if (assetCode !== EXIT.ok) {
      out.forEach(ctx.out);
      err.forEach(ctx.err);
    }
    return ok ? EXIT.ok : EXIT.failed;
  },
};
