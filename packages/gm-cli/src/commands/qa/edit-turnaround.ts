import { homedir } from 'node:os';
import { join } from 'node:path';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import {
  formatTicketClock,
  formatTurnaround,
  turnaroundReport,
  type TurnaroundTicket,
} from '../../qa-edit-turnaround.js';
import { readEnvFile } from '../publish/index.js';

const UNIT_MS = { m: 60_000, h: 3_600_000, d: 86_400_000 } as const;

export const command: GmCommand = {
  name: 'qa edit-turnaround',
  summary: 'time each creator edit from ask to prod: p50/p90 per stage gap, the worst ticket and budgets over',
  usage: '[--since 24h] [--ticket <owner/repo#n>] [--api <url>]',
  example: 'qa edit-turnaround --since 24h',
  flags: {
    since: { type: 'string', help: 'how far back to look, as <n>m, <n>h or <n>d (default 24h)' },
    ticket: { type: 'string', help: 'print one ticket’s stage times instead (owner/repo#n)' },
    api: { type: 'string', help: 'the API the host reaches (default: http://127.0.0.1:<OGM_API_PORT>)' },
  },
  async run(ctx, args, flags) {
    if (args.length > 0) throw new UsageError(`unexpected argument ${args[0]}`, 'gm help qa edit-turnaround');
    const since = /^([1-9]\d{0,4})([mhd])$/u.exec((flags.since as string | undefined) ?? '24h');
    if (!since) throw new UsageError('--since takes <n>m, <n>h or <n>d', 'gm qa edit-turnaround --since 24h');
    const ticket = flags.ticket as string | undefined;
    if (ticket !== undefined && !/^[\w.-]+\/[\w.-]+#[1-9]\d*$/u.test(ticket))
      throw new UsageError('--ticket takes owner/repo#n', 'gm qa edit-turnaround --ticket owner/game#12');
    const envDir = ctx.env?.OGM_ENV_DIR || join(ctx.home ?? homedir(), '.config', 'ogm', 'env');
    const api = readEnvFile(join(envDir, 'api.env'));
    const apiUrl =
      (flags.api as string | undefined) ?? (api.OGM_API_PORT ? `http://127.0.0.1:${api.OGM_API_PORT}` : '');
    if (!apiUrl || !api.OGM_INTERNAL_TOKEN) {
      ctx.err(`qa edit-turnaround: missing OGM_API_PORT or OGM_INTERNAL_TOKEN in ${join(envDir, 'api.env')}`);
      return EXIT.failed;
    }
    const from = new Date(Date.now() - Number(since[1]) * UNIT_MS[since[2] as keyof typeof UNIT_MS]);
    let tickets: TurnaroundTicket[];
    try {
      const response = await fetch(
        `${apiUrl.replace(/\/$/u, '')}/internal/qa/edit-turnaround?since=${encodeURIComponent(from.toISOString())}`,
        { headers: { 'x-ogm-internal': api.OGM_INTERNAL_TOKEN }, signal: AbortSignal.timeout(30_000) },
      );
      if (!response.ok) throw new Error(`the API answered ${response.status}`);
      tickets = ((await response.json()) as { tickets: TurnaroundTicket[] }).tickets;
    } catch (error) {
      ctx.err(`qa edit-turnaround: ${(error as Error).message}`);
      return EXIT.failed;
    }
    const report = turnaroundReport(tickets);
    if (ticket !== undefined) {
      const clock = report.tickets.find((row) => row.id === ticket.toLowerCase());
      if (!clock) {
        ctx.err(`qa edit-turnaround: no stages for ${ticket} since ${from.toISOString()}`);
        return EXIT.failed;
      }
      if (ctx.json) printJson(ctx, clock);
      else for (const line of formatTicketClock(clock)) ctx.out(line);
      return EXIT.ok;
    }
    if (ctx.json) printJson(ctx, { since: from.toISOString(), ...report });
    else {
      ctx.out(`edit turnaround since ${from.toISOString()}: ${tickets.length} tickets`);
      for (const line of formatTurnaround(report)) ctx.out(line);
    }
    return EXIT.ok;
  },
};
