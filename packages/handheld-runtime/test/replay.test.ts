import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const converter = fileURLToPath(new URL('../scripts/replay.mjs', import.meta.url));

it('converts replay text to little-endian OGMR v1 and back', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'ogmrt-replay-test-'));
  try {
    const source = join(scratch, 'replay.txt');
    const binary = join(scratch, 'replay.bin');
    const decoded = join(scratch, 'decoded.txt');
    writeFileSync(source, '# tick mask\r\n0 0x8001 # hold right and south\r\n120 0\r\n');

    execFileSync(process.execPath, [converter, 'txt2bin', source, binary]);
    expect(readFileSync(binary).toString('hex')).toBe('4f474d520100000000000000018000007800000000000000');

    execFileSync(process.execPath, [converter, 'bin2txt', binary, decoded]);
    expect(readFileSync(decoded, 'utf8')).toBe('0 32769\n120 0\n');
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
