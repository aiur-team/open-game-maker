import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it.skipIf(process.platform !== 'linux')(
  'keeps QEMU found through a relative PATH entry usable after changing directories',
  () => {
    const scratch = mkdtempSync(join(tmpdir(), 'ogmrt-arm-runner-test-'));
    try {
      const qemuDir = join(scratch, 'qemu-bin');
      const toolsDir = join(scratch, 'tools');
      const scriptsDir = join(scratch, 'runtime', 'scripts');
      const buildDir = join(scratch, 'runtime', 'build', 'arm');
      for (const directory of [qemuDir, toolsDir, scriptsDir, buildDir]) mkdirSync(directory, { recursive: true });
      const runner = join(scriptsDir, 'test-arm.sh');
      copyFileSync(new URL('../scripts/test-arm.sh', import.meta.url), runner);
      writeFileSync(
        join(scriptsDir, 'fetch-toolchain.sh'),
        "#!/bin/sh\nprintf 'export OGM_MIYOO_SYSROOT=/fake-sysroot\\n'\n",
        {
          mode: 0o755,
        },
      );
      writeFileSync(join(toolsDir, 'cmake'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      writeFileSync(join(toolsDir, 'ctest'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      writeFileSync(
        join(qemuDir, 'qemu-arm-static'),
        `#!/bin/sh
if [ "$1" = --version ]; then
  printf 'qemu stub\\n'
  exit 0
fi
printf 'ogmrt: out of memory: JS heap limit 65536 KB reached at tick 4\\n' >&2
exit 3
`,
        { mode: 0o755 },
      );
      writeFileSync(join(buildDir, 'ogmrt'), Buffer.from('7f454c4601010000000000000000000000002800', 'hex'));

      // Model shells that return the relative PATH entry from command -v.
      const shell = 'command() { printf "%s\\n" qemu-bin/qemu-arm-static; }; . "$0"';
      const output = execFileSync('sh', ['-c', shell, runner], {
        cwd: scratch,
        env: {
          PATH: `qemu-bin:${toolsDir}:/usr/bin:/bin`,
          CMAKE_BUILD_PARALLEL_LEVEL: '1',
        },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      expect(output).toContain('leak OOM ok; elf armhf ok');
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  },
);
