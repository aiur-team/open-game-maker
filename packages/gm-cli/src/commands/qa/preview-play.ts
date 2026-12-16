import { z } from 'zod';

import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { hostEnv } from '../publish/index.js';

const PreviewPlayResult = z.object({
  verdict: z.enum(['pass', 'fail']),
  durationMs: z.number().nonnegative(),
  failure: z
    .enum([
      'session_missing',
      'session_expired',
      'session_unavailable',
      'qa_role_required',
      'coming_soon',
      'access_denied',
      'game_unavailable',
      'generation_changed',
      'play_missing',
      'play_unavailable',
      'frame_missing',
      'first_frame_missing',
    ])
    .optional()
    .catch(undefined),
  scenarioUnchecked: z.boolean().optional(),
});

export const command: GmCommand = {
  name: 'qa preview-play',
  summary: 'check a pinned preview in iPhone-size WebKit on the tailnet as QA',
  usage: '<pinned-review-url>',
  example:
    "qa preview-play 'https://app.example.test/g/g_example/review-play-test?preview=42&build=preview-aabbccdd-0000-0000-0000-000000000000'",
  flags: {},
  async run(ctx, args) {
    const [url] = args;
    const target = url ? URL.parse(url) : null;
    if (
      args.length !== 1 ||
      !target ||
      (target.protocol !== 'https:' && target.protocol !== 'http:') ||
      target.username ||
      target.password ||
      target.hash
    )
      throw new UsageError('one HTTP(S) pinned review URL is required', 'gm help qa preview-play');

    const env = hostEnv(ctx, ctx.home ?? '');
    if (!env.OGM_API_PORT || !env.OGM_INTERNAL_TOKEN)
      throw new UsageError('preview Play check needs the internal token and API port', 'configure api.env');

    const response = await fetch(`http://127.0.0.1:${env.OGM_API_PORT}/internal/qa/preview-play`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ogm-internal': env.OGM_INTERNAL_TOKEN },
      body: JSON.stringify({ url }),
      redirect: 'error',
      signal: AbortSignal.timeout(240_000),
    }).catch(() => {
      throw new CommandError('the local API did not answer the preview Play check');
    });
    if (!response.ok) throw new CommandError(`preview Play check failed (HTTP ${response.status})`);

    const result = PreviewPlayResult.safeParse(await response.json().catch(() => null));
    if (!result.success) throw new CommandError('the local API returned an invalid preview Play result');

    const { verdict, failure, scenarioUnchecked } = result.data;
    if (ctx.json) printJson(ctx, result.data);
    else {
      ctx.out(
        verdict === 'pass'
          ? 'pass: iPhone-size WebKit opened the pinned preview'
          : `fail: ${failure ?? 'preview check failed'}`,
      );
      if (scenarioUnchecked) ctx.out('scenario unchecked: the build declares no scenarios');
    }
    return verdict === 'pass' ? EXIT.ok : EXIT.failed;
  },
};
