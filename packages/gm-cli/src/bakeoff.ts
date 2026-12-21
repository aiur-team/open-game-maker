import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';

import { z } from 'zod';

/* The arm record of skills/gm-bake-off/references/arm-record.md. Kevin 2026-12-19: every arm shows "model, tools,
   time, tokens, cost, and labeling the tools so agents and the reviewer has a sense of trade offs". A record that
   lacks one of them is refused, so the card can never show an arm without its cost or labels. */
const Text = z.string().trim().min(1);
const Seconds = z.number().nonnegative();
const Tool = z
  .object({
    name: Text,
    version: Text,
    source: Text,
    labels: z
      .object({
        where: z.enum(['local', 'cloud']),
        price: Text.regex(/^(free|paid .+)$/u, 'price is "free" or "paid <unit price>"'),
        licence: Text,
        needs_account: Text.regex(/^(no|yes\b.*)$/u, 'needs_account is "no" or "yes: <whose>"'),
        needs_key: Text.regex(/^(no|yes\b.*)$/u, 'needs_key is "no" or "yes: <which>"'),
        gpu: z.enum(['none', 'NUC', 'PC 4080']),
        ai_generated: z.boolean(),
      })
      .strict(),
  })
  .strict();
const Tokens = z.union([
  z.literal('n/a'),
  z
    .object({
      input: z.number().int().nonnegative(),
      output: z.number().int().nonnegative(),
      cached: z.number().int().nonnegative(),
    })
    .strict(),
]);
const Cost = z
  .object({
    usd: z.number().nonnegative(),
    basis: z.enum(['api', 'subscription', 'free', 'quote']),
    source: Text,
    weekly_window_pct: z.number().min(0).max(100).optional(),
  })
  .strict()
  .refine((cost) => cost.basis !== 'subscription' || cost.weekly_window_pct !== undefined, {
    message: 'a subscription cost needs weekly_window_pct (preference image-model-and-bakeoff-cost)',
  });
const Output = z
  .object({
    path: Text,
    format: Text,
    access: z.enum(['editable', 'locked', 'hosted-only']),
    card: z.boolean().optional(),
  })
  .strict();

const Metrics = {
  model: Text,
  tools: z.array(Tool).min(1),
  wall_time_s: Seconds,
  active_time_s: Seconds,
  tokens: Tokens,
  cost_usd: Cost,
  tradeoffs: Text,
};
const Ran = z
  .object({
    arm: Text,
    status: z.enum(['ok', 'failed']),
    reason: Text.optional(),
    ...Metrics,
    outputs: z.array(Output),
  })
  .strict();
/* A skipped or needs-Kevin arm never ran, so it has no time, tokens or outputs; it still names what it would use. */
const NotRun = z
  .object({
    arm: Text,
    status: z.enum(['skipped', 'needs-kevin']),
    reason: Text,
    model: Text,
    tools: Metrics.tools,
    cost_usd: Cost,
    tradeoffs: Text.optional(),
  })
  .strict();
export const ArmRecord = z.discriminatedUnion('status', [Ran, NotRun]).superRefine((arm, ctx) => {
  if (arm.status === 'failed' && !arm.reason)
    ctx.addIssue({ code: 'custom', message: 'a failed arm needs a reason', path: ['reason'] });
  if (arm.status === 'ok' && arm.outputs.length === 0)
    ctx.addIssue({ code: 'custom', message: 'an ok arm lists its outputs', path: ['outputs'] });
  if ('tokens' in arm && arm.tokens === 'n/a' && arm.model !== 'none')
    ctx.addIssue({ code: 'custom', message: 'tokens are "n/a" only for a step with model "none"', path: ['tokens'] });
  if (arm.status === 'needs-kevin' && arm.cost_usd.basis !== 'quote')
    ctx.addIssue({
      code: 'custom',
      message: 'a needs-kevin arm gives the exact price as basis "quote"',
      path: ['cost_usd'],
    });
});
export type ArmRecord = z.infer<typeof ArmRecord>;

export const BakeoffSpec = z.object({ title: Text, budget_usd: z.number().nonnegative().default(0) }).passthrough();
export type BakeoffSpec = z.infer<typeof BakeoffSpec>;

export type Bakeoff = { dir: string; spec: BakeoffSpec; arms: ArmRecord[] };

export class BakeoffError extends Error {}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as unknown;
  } catch {
    throw new BakeoffError(`cannot read ${file}`);
  }
}

/** `<dir>/bakeoff.json` and every `<dir>/<arm>/arm.json`; every problem in every arm is reported at once. */
export function readBakeoff(dir: string): Bakeoff {
  const specFile = join(dir, 'bakeoff.json');
  if (!existsSync(specFile)) throw new BakeoffError(`${specFile} is missing (title, budget_usd)`);
  const spec = BakeoffSpec.safeParse(readJson(specFile));
  if (!spec.success)
    throw new BakeoffError(
      `bakeoff.json: ${spec.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`,
    );
  const problems: string[] = [];
  const arms: ArmRecord[] = [];
  for (const name of readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort()) {
    const file = join(dir, name, 'arm.json');
    if (!existsSync(file)) {
      problems.push(`${name}: arm.json is missing; a failed or skipped arm still records why`);
      continue;
    }
    const parsed = ArmRecord.safeParse(readJson(file));
    if (parsed.success && parsed.data.arm !== name)
      problems.push(`${name}: arm is "${parsed.data.arm}"; name the folder after the arm`);
    else if (parsed.success) arms.push(parsed.data);
    else problems.push(...parsed.error.issues.map((i) => `${name}: ${i.path.join('.') || 'record'} ${i.message}`));
  }
  if (problems.length > 0) throw new BakeoffError(problems.join('\n'));
  if (arms.length === 0) throw new BakeoffError(`${dir} has no arm folders`);
  return { dir, spec: spec.data, arms };
}

const usd = (value: number) => `$${value.toFixed(2)}`;

function duration(seconds: number): string {
  const total = Math.round(seconds);
  const [h, m, s] = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60];
  if (h > 0) return `${h}h${String(m).padStart(2, '0')}m`;
  return m > 0 ? `${m}m${s > 0 ? `${String(s).padStart(2, '0')}s` : ''}` : `${s}s`;
}

function count(value: number): string {
  return value >= 1e6 ? `${(value / 1e6).toFixed(1)}M` : value >= 1e3 ? `${Math.round(value / 1e3)}k` : String(value);
}

export function costText(cost: ArmRecord['cost_usd']): string {
  if (cost.basis === 'subscription') return `${usd(cost.usd)} est. (${cost.weekly_window_pct}% weekly window)`;
  if (cost.basis === 'quote') return `needs ${usd(cost.usd)}`;
  return usd(cost.usd);
}

export function toolChips(arm: ArmRecord): string {
  return arm.tools
    .map((tool) => {
      const l = tool.labels;
      const chips = [l.where, l.price, l.licence, `gpu ${l.gpu}`];
      if (l.needs_account !== 'no') chips.push(`account ${l.needs_account.replace(/^yes:?\s*/u, '') || 'yes'}`);
      if (l.needs_key !== 'no') chips.push(`key ${l.needs_key.replace(/^yes:?\s*/u, '') || 'yes'}`);
      if (l.ai_generated) chips.push('ai-generated');
      return `${tool.name} ${tool.version} [${chips.join('] [')}]`;
    })
    .join(' + ');
}

/** The metrics row under an arm's media: model · tool chips · time · tokens · $ · trade-off. */
export function metricsRow(arm: ArmRecord): string {
  const ran = arm.status === 'ok' || arm.status === 'failed';
  const time = ran ? `${duration(arm.wall_time_s)} wall, ${duration(arm.active_time_s)} active` : 'not run';
  const tokens = !ran
    ? '—'
    : arm.tokens === 'n/a'
      ? 'tokens n/a'
      : `${count(arm.tokens.input)} in / ${count(arm.tokens.output)} out / ${count(arm.tokens.cached)} cached`;
  const parts = [arm.model, toolChips(arm), time, tokens, costText(arm.cost_usd)];
  if (arm.tradeoffs) parts.push(arm.tradeoffs);
  if (arm.status !== 'ok') parts.unshift(`${arm.status.toUpperCase()}: ${arm.reason}`);
  return parts.join(' · ');
}

export type Spend = { real_usd: number; estimated_usd: number; needs_kevin_usd: number; budget_usd: number };

/** Real spend counts only API-billed arms that ran; a subscription is an estimate and a quote was never spent. */
export function spend(bakeoff: Bakeoff): Spend {
  const sum = (pick: (arm: ArmRecord) => boolean) =>
    Math.round(bakeoff.arms.filter(pick).reduce((total, arm) => total + arm.cost_usd.usd, 0) * 1e4) / 1e4;
  const ran = (arm: ArmRecord) => arm.status === 'ok' || arm.status === 'failed';
  return {
    real_usd: sum((arm) => ran(arm) && arm.cost_usd.basis === 'api'),
    estimated_usd: sum((arm) => ran(arm) && arm.cost_usd.basis === 'subscription'),
    needs_kevin_usd: sum((arm) => arm.status === 'needs-kevin'),
    budget_usd: bakeoff.spec.budget_usd,
  };
}

export function spendLine(total: Spend): string {
  const parts = [`Spend: ${usd(total.real_usd)} of ${usd(total.budget_usd)} budget`];
  if (total.estimated_usd > 0) parts.push(`${usd(total.estimated_usd)} API-equivalent est. on subscriptions`);
  if (total.needs_kevin_usd > 0) parts.push(`${usd(total.needs_kevin_usd)} more needs Kevin`);
  return parts.join(' · ');
}

const cell = (text: string) => text.replace(/\|/gu, '\\|');

export function markdownTable(bakeoff: Bakeoff): string {
  const rows = bakeoff.arms.map((arm) => `| ${cell(arm.arm)} | ${arm.status} | ${cell(metricsRow(arm))} |`);
  return [
    `# ${bakeoff.spec.title}`,
    '',
    '| Arm | Status | Metrics |',
    '|---|---|---|',
    ...rows,
    '',
    spendLine(spend(bakeoff)),
  ].join('\n');
}

const MEDIA: Record<string, string> = {
  '.png': 'still',
  '.jpg': 'still',
  '.jpeg': 'still',
  '.webp': 'still',
  '.gif': 'gif',
  '.mp4': 'video',
  '.webm': 'video',
};

/**
 * The one final side-by-side review card (the review relay's card.json): each arm's `card` outputs (paths relative to
 * the arm's folder), labelled with its metrics row, and the table with the spend line as its notes.
 */
export function reviewCard(bakeoff: Bakeoff) {
  const problems: string[] = [];
  const ran = bakeoff.arms.flatMap((arm) => ('outputs' in arm ? [arm] : []));
  const media = ran.flatMap((arm) => {
    const items = arm.outputs
      .filter((output) => output.card && MEDIA[extname(output.path).toLowerCase()])
      .map((output) => ({
        file: resolve(bakeoff.dir, arm.arm, output.path),
        kind: MEDIA[extname(output.path).toLowerCase()]!,
        label: `${arm.arm} · ${metricsRow(arm)}`,
      }));
    /* An ok arm without media on the card would be an option the reviewer cannot see. */
    if (arm.status === 'ok' && items.length === 0) problems.push(`${arm.arm}: no "card": true image or video output`);
    for (const item of items) if (!existsSync(item.file)) problems.push(`${arm.arm}: ${item.file} does not exist`);
    return items;
  });
  if (problems.length > 0) throw new BakeoffError(problems.join('\n'));
  return {
    title: bakeoff.spec.title,
    kind: 'mock',
    phase: 'mock',
    round: 'bake-off',
    options: ran.filter((arm) => arm.status === 'ok').map((arm) => arm.arm),
    notes: markdownTable(bakeoff),
    media,
    ai_generated: ran.some((arm) => arm.tools.some((tool) => tool.labels.ai_generated)),
  };
}
