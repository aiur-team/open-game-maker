import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { basename } from 'node:path';
import { createHash } from 'node:crypto';

import { ReviewSubmission, type ViewportId } from '@ogm/contracts';
import { validateReviewClip } from '@ogm/gm-verify';
import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { AmbiguousGameError, gameDir, hasRootGame, workspaceRoot } from '../../outbox.js';
import { verifyImageProvenance } from '../../image-provenance.js';
import { submitReviewRelay } from '../../review-relay.js';
import { putBlob } from '../../blobs.js';
import { buildComposites } from '../../review-composites.js';
import { reviewAudioType, validateReviewAudio } from '../../review-audio.js';
import { previewGame } from '../../preview-game.js';

export const command: GmCommand = {
  name: 'review post',
  summary: 'post a review round from a JSON submission',
  usage: '<submission.json> [--allow-long-clip] [--game <slug>]',
  flags: {
    game: { type: 'string', help: 'registered slug for a standalone game without a scoped token' },
    'allow-long-clip': {
      type: 'boolean',
      default: false,
      help: 'allow a clip over 20 seconds when the ticket requests it',
    },
  },
  async run(ctx, args, flags) {
    if (args.length !== 1) throw new UsageError('provide a submission JSON file', 'gm help review post');
    let input: unknown;
    try {
      input = JSON.parse(readFileSync(args[0]!, 'utf8')) as unknown;
    } catch {
      throw new UsageError('cannot read submission JSON', 'gm help review post');
    }
    const parsed = ReviewSubmission.safeParse(input);
    if (!parsed.success) throw new CommandError(parsed.error.issues.map((issue) => issue.message).join('; '));
    if (parsed.data.media.some((media) => media.kind === 'audio' && !media.ref.startsWith('file:')))
      throw new CommandError('review audio must use a workspace file ref so it can be uploaded and played');
    for (const media of parsed.data.media) {
      if (media.kind === 'build' && media.ref === 'live') media.ref = `live-${parsed.data.id}`;
    }
    /* The creator plays a review in place, so every playable build starts in the slice it reviews (#1281). */
    if (parsed.data.media.some((media) => media.kind === 'build' && !media.scenario))
      throw new UsageError(
        'a playable build item names no scenario',
        'declare the slice in the game\'s scenarios and add "scenario": "<name>" to the build item',
      );
    if (parsed.data.media.some((media) => media.kind === 'build' && !media.notes?.length))
      throw new UsageError(
        'a playable build item carries no playtest notes',
        'add "notes": ["what was checked", "what still needs attention"] to the build item',
      );
    const root = realpathSync(workspaceRoot(ctx.cwd));
    const previewFile = join(root, '.gm', 'context', 'preview.json');
    const scoped = existsSync(previewFile)
      ? (JSON.parse(readFileSync(previewFile, 'utf8')) as { token?: unknown })
      : null;
    let scopedSlug: string | undefined;
    if (typeof scoped?.token === 'string' && scoped.token) {
      let slug: unknown;
      try {
        const parts = scoped.token.split('.');
        if (parts.length !== 2 || !parts[0] || !parts[1]) throw new Error();
        slug = (JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as { game?: unknown }).game;
      } catch {
        throw new CommandError('invalid scoped preview token');
      }
      if (typeof slug !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/u.test(slug))
        throw new CommandError('invalid game in scoped preview token');
      if (typeof flags.game === 'string' && flags.game !== slug)
        throw new CommandError('requested game does not match the scoped preview token');
      const localGame = gameDir(ctx.cwd, root);
      const pathParts = relative(root, realpathSync(ctx.cwd)).split(sep);
      if (
        localGame === root &&
        pathParts[0] === 'games' &&
        pathParts[1] &&
        hasRootGame(root) &&
        existsSync(join(root, 'package.json')) &&
        !existsSync(join(root, '.ogm-build.json'))
      )
        throw new AmbiguousGameError();
      const cwdGame =
        localGame !== root
          ? basename(localGame)
          : hasRootGame(root) && existsSync(join(root, 'package.json'))
            ? null
            : pathParts[0] === 'games' && pathParts[1]
              ? pathParts[1]
              : null;
      if (cwdGame && cwdGame !== slug)
        throw new CommandError(`game_mismatch: token game ${slug}, current game ${cwdGame}`);
      scopedSlug = slug;
    }
    for (const media of parsed.data.media) {
      if (media.kind !== 'still' || !media.ref.startsWith('file:')) continue;
      const candidate = resolve(ctx.cwd, media.ref.slice(5));
      if (!existsSync(candidate)) continue;
      const imagePath = realpathSync(candidate);
      const imageRelative = relative(root, imagePath);
      if (
        !imageRelative ||
        imageRelative === '..' ||
        imageRelative.startsWith(`..${sep}`) ||
        imageRelative.split(sep).includes('.gm')
      )
        throw new CommandError('review media must be inside the workspace');
      const sidecar = `${imagePath}.provenance.json`;
      if (!existsSync(sidecar)) continue;
      const sidecarPath = realpathSync(sidecar);
      const sidecarRelative = relative(root, sidecarPath);
      if (!sidecarRelative || sidecarRelative === '..' || sidecarRelative.startsWith(`..${sep}`))
        throw new CommandError('image provenance must be inside the workspace');
      let provenance: unknown;
      try {
        provenance = JSON.parse(readFileSync(sidecarPath, 'utf8')) as unknown;
      } catch {
        throw new CommandError(`invalid image provenance record: ${sidecarRelative}`);
      }
      try {
        media.provenance = verifyImageProvenance(root, imagePath, provenance, sidecarRelative);
      } catch (error) {
        throw new CommandError(error instanceof Error ? error.message : String(error));
      }
    }
    const slottedStills = parsed.data.media.filter(
      (media): media is Extract<(typeof parsed.data.media)[number], { kind: 'still' }> =>
        media.kind === 'still' && Boolean(media.slot),
    );
    if (parsed.data.category === 'art' && slottedStills.length) {
      if (!slottedStills.some((still) => still.viewport === 'phone-portrait' || !still.viewport))
        throw new CommandError('art round needs a phone-portrait image (aspect sets, gm-image-mock)');
      const compositeInputs = slottedStills.map((still) => {
        if (!still.ref.startsWith('file:'))
          throw new CommandError('slotted review stills must use workspace file refs');
        return { ...still, ref: resolve(ctx.cwd, still.ref.slice(5)) };
      });
      const composites = await buildComposites(compositeInputs, root);
      let slottedIndex = 0;
      parsed.data.media = parsed.data.media.flatMap((media) => {
        if (media.kind !== 'still' || !media.slot || !media.ref.startsWith('file:')) return [media];
        const input = slottedStills[slottedIndex++];
        if (!input) return [];
        const viewports: readonly ViewportId[] = input.viewport
          ? [input.viewport]
          : composites.map(({ viewport }) => viewport);
        return viewports.flatMap((viewport) => {
          const path = composites.find((composite) => composite.viewport === viewport)?.path;
          if (!path) return [];
          const still = { kind: media.kind, ref: media.ref, role: media.role };
          return [{ ...still, ref: `file:${relative(root, path)}`, viewport }];
        });
      });
    }
    parsed.data.media.sort((a, b) => {
      const order: readonly ViewportId[] = [
        'phone-portrait',
        'phone-landscape',
        'tablet-portrait',
        'tablet-landscape',
        'desktop',
      ];
      const viewportOrder = (media: (typeof parsed.data.media)[number]) =>
        media.kind === 'still' && media.viewport ? order.indexOf(media.viewport) : order.length;
      return viewportOrder(a) - viewportOrder(b);
    });
    const attachments: { index: number; bytes: Buffer; mime: string }[] = [];
    for (const [index, media] of parsed.data.media.entries()) {
      if (media.kind === 'clip' && !media.ref.startsWith('file:'))
        throw new CommandError('review clips must use a workspace file ref so their opening can be checked');
      if ((media.kind !== 'still' && media.kind !== 'clip' && media.kind !== 'audio') || !media.ref.startsWith('file:'))
        continue;
      const path = realpathSync(resolve(ctx.cwd, media.ref.slice(5)));
      const local = relative(root, path);
      if (!local || local === '..' || local.startsWith(`..${sep}`) || local.split(sep).includes('.gm'))
        throw new CommandError('review media must be inside the workspace outside .gm');
      const mime =
        media.kind === 'clip'
          ? 'video/mp4'
          : media.kind === 'audio'
            ? /\.wav$/iu.test(path)
              ? 'audio/wav'
              : /\.mp3$/iu.test(path)
                ? 'audio/mpeg'
                : /\.ogg$/iu.test(path)
                  ? 'audio/ogg'
                  : 'audio/mp4'
            : /\.png$/iu.test(path)
              ? 'image/png'
              : 'image/jpeg';
      if (
        (media.kind === 'clip' && !/\.mp4$/iu.test(path)) ||
        (media.kind === 'still' && !/\.(png|jpe?g)$/iu.test(path)) ||
        (media.kind === 'audio' && !/\.(wav|mp3|ogg|m4a)$/iu.test(path))
      )
        throw new CommandError('review media must be a PNG, JPEG, MP4, WAV, MP3, OGG, or M4A');
      const stat = statSync(path);
      if (!stat.isFile() || stat.size <= 0 || stat.size > 64 * 1024 * 1024)
        throw new CommandError('invalid review media size');
      if (media.kind === 'clip') {
        try {
          validateReviewClip(path, 'ffmpeg', flags['allow-long-clip'] === true);
        } catch (error) {
          throw new CommandError(
            `review clip failed validation: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      if (media.kind === 'audio') validateReviewAudio(path, reviewAudioType(path)!.format);
      const bytes = readFileSync(path);
      if (!bytes.length || bytes.length > 64 * 1024 * 1024) throw new CommandError('review media exceeds size limit');
      media.ref = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
      attachments.push({ index, bytes, mime });
    }
    if (typeof scoped?.token === 'string' && scopedSlug) {
      ctx.out(await submitReviewRelay(root, scopedSlug, scoped.token, parsed.data, attachments));
      return EXIT.ok;
    }
    const game = gameDir(ctx.cwd, root);
    const slug = typeof flags.game === 'string' ? previewGame(root, game, undefined, flags.game) : basename(game);
    if (parsed.data.media.some((media) => media.kind === 'audio'))
      throw new CommandError('mock audio requires a ticket-scoped preview credential');
    if (!ctx.blobApi)
      throw new UsageError('no daemon upload configuration', 'run inside a configured worker workspace');
    for (const attachment of attachments) {
      const media = parsed.data.media[attachment.index]!;
      await putBlob(ctx, attachment.bytes, media.ref.slice(7), attachment.mime);
    }
    const secret = readFileSync(ctx.blobApi.secretFile, 'utf8').trim();
    if (!secret) throw new CommandError('daemon hook secret is empty');
    const response = await fetch(
      `${ctx.blobApi.url.replace(/\/+$/, '')}/internal/games/${encodeURIComponent(slug)}/review-rounds`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
        body: JSON.stringify(parsed.data),
        signal: AbortSignal.timeout(20_000),
      },
    );
    const body = await response.text();
    if (!response.ok) throw new CommandError(`review post failed (HTTP ${response.status}): ${body}`);
    ctx.out(body);
    return EXIT.ok;
  },
};
