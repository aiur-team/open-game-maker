import { spawn } from 'node:child_process';
import { loadavg } from 'node:os';

import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';

export type ControlRole = 'new' | 'good' | 'bad';
export type RunOutcome = 'pass' | 'fail' | 'inconclusive';
export type LoadTriple = [number, number, number];

export type ControlRun = {
  role: ControlRole;
  build: string;
  command: string[];
  exitCode: number | null;
  signal?: NodeJS.Signals;
  outcome: RunOutcome;
  ms: number;
  loadAverage: LoadTriple;
  log: string;
};

export type ControlReport = {
  verdict: 'pass' | 'fail' | 'inconclusive';
  fault: 'none' | 'build' | 'check' | 'check-or-machine';
  reason: string;
  loadAverage: LoadTriple;
  runs: ControlRun[];
};

const MAX_LOG_CHARS = 256 * 1024;
const KILL_GRACE_MS = 5_000;
const TIMEOUT_EXITS = new Set<number>([EXIT.timeout, 124]);

function currentLoad(): LoadTriple {
  const [one = 0, five = 0, fifteen = 0] = loadavg();
  const round = (value: number) => Math.round(value * 100) / 100;
  return [round(one), round(five), round(fifteen)];
}

function formatLoad(load: LoadTriple): string {
  return load.map((value) => value.toFixed(2)).join(', ');
}

function classifyExit(code: number | null): RunOutcome {
  if (code === EXIT.ok) return 'pass';
  if (code === EXIT.host || (code !== null && TIMEOUT_EXITS.has(code))) return 'inconclusive';
  return 'fail';
}

function inconclusiveReason(run: ControlRun): string {
  if (run.exitCode === EXIT.host) return `${run.role} build check exited 75`;
  if (run.exitCode !== null && TIMEOUT_EXITS.has(run.exitCode)) {
    return `${run.role} build check timed out (exit ${run.exitCode})`;
  }
  return 'the check or the machine is at fault';
}

function substituteBuild(template: readonly string[], build: string): string[] {
  return template.map((arg) => arg.replaceAll('{build}', build));
}

async function runCheck(
  cwd: string,
  template: readonly string[],
  build: string,
  role: ControlRole,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<{ run: ControlRun; aborted: boolean }> {
  const command = substituteBuild(template, build);
  const [executable, ...childArgs] = command;
  const started = Date.now();
  return new Promise((resolveRun, rejectRun) => {
    /* Own process group so cancelling gm qa control also stops nested browsers or runners. */
    const child = spawn(executable!, childArgs, {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });
    let log = '';
    let truncated = false;
    const append = (chunk: Buffer) => {
      const next = log + chunk.toString('utf8');
      if (next.length > MAX_LOG_CHARS) {
        log = next.slice(-MAX_LOG_CHARS);
        truncated = true;
      } else log = next;
    };
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);

    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const signalGroup = (sig: NodeJS.Signals) => {
      if (!child.pid) return;
      try {
        process.kill(-child.pid, sig);
      } catch {
        /* already exited */
      }
    };
    const stop = () => {
      signalGroup('SIGTERM');
      killTimer ??= setTimeout(() => signalGroup('SIGKILL'), KILL_GRACE_MS);
    };
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();

    child.once('error', (error) => {
      if (killTimer) clearTimeout(killTimer);
      signal.removeEventListener('abort', stop);
      rejectRun(new CommandError(`check command "${executable}" could not start: ${error.message}`));
    });
    child.once('close', (code, termSignal) => {
      if (killTimer) clearTimeout(killTimer);
      signal.removeEventListener('abort', stop);
      const finalLog = truncated ? `[log truncated]\n${log}` : log;
      resolveRun({
        aborted: signal.aborted,
        run: {
          role,
          build,
          command,
          exitCode: code,
          ...(termSignal ? { signal: termSignal } : {}),
          outcome: classifyExit(code),
          ms: Date.now() - started,
          loadAverage: currentLoad(),
          log: finalLog,
        },
      });
    });
  });
}

function formatReport(report: ControlReport): string[] {
  const lines = [`load average: ${formatLoad(report.loadAverage)}`];
  for (const run of report.runs) {
    const status = run.signal ? `signal ${run.signal}` : `exit ${run.exitCode}`;
    const load = formatLoad(run.loadAverage);
    lines.push(`--- ${run.role} (${run.build}) [${run.outcome}, ${status}, ${run.ms}ms, load ${load}] ---`);
    const trimmed = run.log.replace(/\r?\n$/u, '');
    if (trimmed.length === 0) lines.push('(no output)');
    else lines.push(...trimmed.split(/\r?\n/u));
  }
  lines.push(`${report.verdict}: ${report.reason}`);
  return lines;
}

function makeReport(
  verdict: ControlReport['verdict'],
  fault: ControlReport['fault'],
  reason: string,
  runs: ControlRun[],
): ControlReport {
  return { verdict, fault, reason, loadAverage: currentLoad(), runs };
}

function exitFor(verdict: ControlReport['verdict']): number {
  if (verdict === 'pass') return EXIT.ok;
  return verdict === 'inconclusive' ? EXIT.host : EXIT.failed;
}

async function evaluate(
  execute: (role: ControlRole, build: string) => Promise<{ run: ControlRun; aborted: boolean }>,
  builds: { build: string; good: string; bad?: string },
): Promise<{ report?: ControlReport; aborted: boolean }> {
  const runs: ControlRun[] = [];
  const step = async (role: ControlRole, target: string) => {
    const result = await execute(role, target);
    if (!result.aborted) runs.push(result.run);
    return result;
  };

  const first = await step('new', builds.build);
  if (first.aborted) return { aborted: true };
  if (first.run.outcome === 'inconclusive') {
    return {
      aborted: false,
      report: makeReport('inconclusive', 'check-or-machine', inconclusiveReason(first.run), runs),
    };
  }

  const newPassed = first.run.outcome === 'pass';
  if (!newPassed) {
    const good = await step('good', builds.good);
    if (good.aborted) return { aborted: true };
    if (good.run.outcome === 'inconclusive') {
      return {
        aborted: false,
        report: makeReport('inconclusive', 'check-or-machine', inconclusiveReason(good.run), runs),
      };
    }
    if (good.run.outcome === 'fail') {
      return {
        aborted: false,
        report: makeReport(
          'inconclusive',
          'check-or-machine',
          'the check or the machine is at fault (both new and good builds failed)',
          runs,
        ),
      };
    }
  }

  if (builds.bad !== undefined) {
    const bad = await step('bad', builds.bad);
    if (bad.aborted) return { aborted: true };
    if (bad.run.outcome === 'inconclusive') {
      return {
        aborted: false,
        report: makeReport('inconclusive', 'check-or-machine', inconclusiveReason(bad.run), runs),
      };
    }
    if (bad.run.outcome === 'pass') {
      return {
        aborted: false,
        report: makeReport(
          'fail',
          'check',
          'failure of the check (passed on known-broken build, proves nothing)',
          runs,
        ),
      };
    }
  }

  if (newPassed) {
    const reason = builds.bad !== undefined ? 'new build passed; known-broken build failed' : 'new build passed';
    return { aborted: false, report: makeReport('pass', 'none', reason, runs) };
  }
  return {
    aborted: false,
    report: makeReport('fail', 'build', 'the build is at fault (new build failed, good build passed)', runs),
  };
}

export const command: GmCommand = {
  name: 'qa control',
  summary: 'rerun a red check on the last good build before blaming the game',
  usage: '--build <new> --good <last good> [--bad <known broken>] -- <check command with {build}>',
  example: 'qa control --build games/blobs-new --good games/blobs-good -- gm qa playtest {build} --all-modes',
  flags: {
    build: { type: 'string', help: 'new build to check (substitutes {build})' },
    good: { type: 'string', help: 'last known good build, run only when --build fails' },
    bad: { type: 'string', help: 'known broken build; if the check passes on it, fail the check' },
  },
  async run(ctx, args, flags) {
    const build = typeof flags.build === 'string' ? flags.build : '';
    const good = typeof flags.good === 'string' ? flags.good : '';
    if (!build || !good) throw new UsageError('--build and --good are required', 'gm help qa control');
    const bad = flags.bad === undefined ? undefined : typeof flags.bad === 'string' ? flags.bad : '';
    if (bad !== undefined && !bad) throw new UsageError('--bad must be non-empty', 'gm help qa control');
    if (args.length === 0 || !args[0]) {
      throw new UsageError('a check command with {build} is required after --', 'gm help qa control');
    }
    if (!args.some((arg) => arg.includes('{build}'))) {
      throw new UsageError('check command must include {build}', 'gm help qa control');
    }

    const abort = new AbortController();
    const stop = () => abort.abort();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    try {
      const outcome = await evaluate(
        (role, target) => runCheck(ctx.cwd, args, target, role, ctx.env ?? {}, abort.signal),
        { build, good, ...(bad !== undefined ? { bad } : {}) },
      );
      if (outcome.aborted || !outcome.report) return 130;
      if (ctx.json) printJson(ctx, outcome.report);
      else for (const line of formatReport(outcome.report)) ctx.out(line);
      return exitFor(outcome.report.verdict);
    } finally {
      process.removeListener('SIGINT', stop);
      process.removeListener('SIGTERM', stop);
    }
  },
};
