import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const cmake = 'cmake';
const testDir = fileURLToPath(new URL('.', import.meta.url));
const cmakeVersion =
  process.platform === 'linux' ? spawnSync(cmake, ['--version'], { encoding: 'utf8' }).stdout : undefined;
const [, major, minor] = cmakeVersion?.match(/^cmake version (\d+)\.(\d+)/) ?? [];
const supportsCMake = Number(major) > 3 || (major === '3' && Number(minor) >= 25);

describe.skipIf(!supportsCMake)('CTest parity', () => {
  let scratch: string;

  beforeEach(() => {
    scratch = mkdtempSync(join(tmpdir(), 'ogmrt-parity-test-'));
  });

  afterEach(() => {
    rmSync(scratch, { recursive: true, force: true });
  });

  function runtime(name: string, script: string) {
    const path = join(scratch, name);
    writeFileSync(path, `#!/bin/sh\nset -eu\n${script}\n`, { mode: 0o755 });
    return path;
  }

  function runCase(
    script: string,
    name: string,
    binary: string,
    output: string,
    x86Outputs?: string,
    args: string[] = [],
  ) {
    const x86Env = x86Outputs ? `OGM_X86_TEST_OUTPUTS=${x86Outputs}` : '--unset=OGM_X86_TEST_OUTPUTS';
    return spawnSync(
      cmake,
      [
        '-E',
        'env',
        x86Env,
        cmake,
        `-DCASE=${name}`,
        `-DRUNTIME=${binary}`,
        `-DSCRATCH=${join(output, name)}`,
        ...args,
        '-P',
        script,
      ],
      { encoding: 'utf8' },
    );
  }

  it('checks the raw state record for the second seed against x86', () => {
    const seeded = (seedTwoFingerprint: string) => `
printf '%s\\n' 'summary ticks=1 boot_work_units=0 work_units=0 max_wu_per60=0 heap_peak_kb=0'
case "$*" in
  *'--seed 2'*) printf '%s\\n' 'state {"tick":1,"state":[0.7342509443406016,0.32499843230471015,0.28529605525545776],"fingerprint":"${seedTwoFingerprint}"}' ;;
  *) printf '%s\\n' 'state {"tick":1,"state":[0.6270739405881613,0.002735721180215478,0.5274470399599522],"fingerprint":"${'1'.repeat(64)}"}' ;;
esac`;
    const script = join(testDir, 'run_cli.cmake');
    const x86 = join(scratch, 'x86');
    const baseline = runCase(script, 'seeded-random', runtime('x86-runtime', seeded('2'.repeat(64))), x86);
    expect(baseline.status, baseline.stderr).toBe(0);

    const arm = runtime('arm-runtime', seeded('3'.repeat(64)));
    const mismatch = runCase(script, 'seeded-random', arm, join(scratch, 'arm'), x86);
    expect(mismatch.status).toBe(1);
    expect(mismatch.stderr).toContain('seeded-random: seed-2-state.jsonl differs from x86');
  });

  it('rejects an additional state record even when the first matches x86', () => {
    const report = `
printf '%s\\n' 'summary ticks=1 boot_work_units=0 work_units=0 max_wu_per60=0 heap_peak_kb=0'
printf '%s\\n' 'state {"tick":1,"state":0,"fingerprint":"${'a'.repeat(64)}"}'`;
    const script = join(testDir, 'run_scenario.cmake');
    const x86 = join(scratch, 'x86');
    const arm = join(scratch, 'arm');
    const args = ['-DTICKS=1', '-DEXPECTED_STATE=0'];
    const baseline = runCase(script, 'timers', runtime('x86-runtime', report), x86, undefined, args);
    expect(baseline.status, baseline.stderr).toBe(0);

    const extraRecord = `printf '%s\\n' 'state {"tick":1,"state":1,"fingerprint":"${'b'.repeat(64)}"}'`;
    const mismatch = runCase(script, 'timers', runtime('arm-runtime', `${report}\n${extraRecord}`), arm, x86, args);
    expect(mismatch.status).toBe(1);
    expect(mismatch.stderr).toContain('Expected exactly one state line');
  });

  it('checks state-only work totals and windows while allowing architecture-specific heap usage', () => {
    const report = (work: number, firstWindow: number, secondWindow: number, heap: number) => `
printf '%s\\n' 'perf t=60 work_units=${firstWindow} heap_kb=${heap}'
printf '%s\\n' 'perf t=120 work_units=${secondWindow} heap_kb=${heap}'
printf '%s\\n' 'summary ticks=120 boot_work_units=0 work_units=${work} max_wu_per60=2 heap_peak_kb=${heap}'
printf '%s\\n' 'state {"tick":120,"state":0,"fingerprint":"${'a'.repeat(64)}"}'`;
    const script = join(testDir, 'run_scenario.cmake');
    const x86 = join(scratch, 'x86');
    const arm = join(scratch, 'arm');
    const args = ['-DTICKS=120', '-DEXPECTED_STATE=0'];
    const baseline = runCase(script, 'timers', runtime('x86-runtime', report(3, 1, 2, 20)), x86, undefined, args);
    expect(baseline.status, baseline.stderr).toBe(0);

    const heapOnly = runCase(script, 'timers', runtime('arm-runtime', report(3, 1, 2, 10)), arm, x86, args);
    expect(heapOnly.status, heapOnly.stderr).toBe(0);

    for (const mismatchedReport of [report(4, 1, 2, 10), report(3, 2, 1, 10)]) {
      const mismatch = runCase(script, 'timers', runtime('arm-runtime', mismatchedReport), arm, x86, args);
      expect(mismatch.status).toBe(1);
      expect(mismatch.stderr).toContain('timers: state.jsonl.work differs from x86');
    }
  });

  it.each([
    { name: 'exit-request', exit: 'ok', ticks: 5, diagnostic: '' },
    {
      name: 'uncaught-error',
      exit: 'error',
      ticks: 10,
      diagnostic: `printf '%s\\n' 'ogmrt: uncaught RangeError: boom' 'throw.js:1' >&2\nexit 2`,
    },
  ])(
    'checks deterministic CLI work for $name while allowing different heap usage',
    ({ name, exit, ticks, diagnostic }) => {
      const stats = (work: number, heap: number) => `
printf '%s\\n' '{"exit":"${exit}","ticks":${ticks},"workUnits":${work},"bootWorkUnits":3,"maxWuPer60":0,"peakHeapBytes":${heap}}' > stats.json
${diagnostic}`;
      const script = join(testDir, 'run_cli.cmake');
      const x86 = join(scratch, 'x86');
      const arm = join(scratch, 'arm');
      const baseline = runCase(script, name, runtime('x86-runtime', stats(2, 20)), x86);
      expect(baseline.status, baseline.stderr).toBe(0);

      const heapOnly = runCase(script, name, runtime('arm-runtime', stats(2, 10)), arm, x86);
      expect(heapOnly.status, heapOnly.stderr).toBe(0);

      const mismatch = runCase(script, name, runtime('arm-runtime', stats(4, 10)), arm, x86);
      expect(mismatch.status).toBe(1);
      expect(mismatch.stderr).toContain(`${name}: work-stats.txt differs from x86`);
    },
  );

  it.each([
    ['a changed traced frame', 'printf wrong > 0.ppm', 'Frame 0 differs from the PPM or PNG golden'],
    ['missing traced stats', ':', 'stats.json'],
  ])('rejects %s on a fixture rerun', (_case, mutation, diagnostic) => {
    const fixtures = join(scratch, 'tests');
    mkdirSync(join(fixtures, 'expected'), { recursive: true });
    mkdirSync(join(fixtures, 'golden'));
    for (const file of ['common.cmake', 'run_fixture.cmake']) copyFileSync(join(testDir, file), join(fixtures, file));
    const fingerprint = 'a'.repeat(64);
    const frame = 'frame';
    writeFileSync(join(fixtures, 'golden', 'dot-chase-0.png'), frame);
    writeFileSync(
      join(fixtures, 'expected', 'dot-chase.json'),
      JSON.stringify({
        ticks: 60,
        state: 0,
        fingerprint,
        work_units: 1,
        dumps: { 0: createHash('sha256').update(frame).digest('hex') },
      }),
    );
    const render = (tracedOutput: string) => `
printf frame > 0.ppm
printf frame > 0.png
printf '%s\\n' 'summary ticks=60 boot_work_units=0 work_units=1 max_wu_per60=1 heap_peak_kb=0'
printf '%s\\n' 'state {"tick":60,"state":0,"fingerprint":"${fingerprint}"}'
printf '%s\\n' 'perf t=60 work_units=1 heap_kb=0'
case "$*" in
  *'--trace'*) printf '%s\\n' '{}' > trace.jsonl; ${tracedOutput} ;;
esac`;
    const writeStats = `printf '%s\\n' '{"workUnits":2}' > stats.json`;
    const script = join(fixtures, 'run_fixture.cmake');
    const output = join(scratch, 'output');
    const args = ['-DLOGICAL=2x2', '-DREPEATS=2'];
    const baseline = runCase(
      script,
      'dot-chase',
      runtime('fixture-runtime', render(writeStats)),
      output,
      undefined,
      args,
    );
    expect(baseline.status, baseline.stderr).toBe(0);

    const tracedOutput = mutation === ':' ? mutation : `${writeStats}; ${mutation}`;
    const invalid = runtime('fixture-runtime', render(tracedOutput));
    const result = runCase(script, 'dot-chase', invalid, output, undefined, args);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(diagnostic);
  });
});
