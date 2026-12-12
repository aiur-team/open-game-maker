import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const check = fileURLToPath(new URL('../scripts/check-needed.sh', import.meta.url));
const stage = fileURLToPath(new URL('../scripts/stage-miyoo.sh', import.meta.url));
const codeAddress = 0x10000;

function armExecutable(entry: number, { codeSize = 4, availableBytes = 4, truncatedDataSegment = false } = {}): Buffer {
  const headerSize = 52;
  const programHeaderSize = 32;
  const pageSize = 0x1000;
  const codeOffset = pageSize;
  const binary = Buffer.alloc(codeSize ? codeOffset + availableBytes : headerSize);
  binary.set([0x7f, 0x45, 0x4c, 0x46, 1, 1, 1]); // ELF32, little endian, version 1
  binary.writeUInt16LE(2, 16); // ET_EXEC
  binary.writeUInt16LE(40, 18); // EM_ARM
  binary.writeUInt32LE(1, 20); // ELF version
  binary.writeUInt32LE(entry, 24);
  binary.writeUInt32LE(0x05000400, 36); // EABI5, hard-float ABI
  binary.writeUInt16LE(headerSize, 40);
  function writeLoad(header: number, offset: number, address: number, size: number, flags: number) {
    binary.writeUInt32LE(1, header); // PT_LOAD
    binary.writeUInt32LE(offset, header + 4);
    binary.writeUInt32LE(address, header + 8);
    binary.writeUInt32LE(address, header + 12);
    binary.writeUInt32LE(size, header + 16);
    binary.writeUInt32LE(size + 4, header + 20); // Unbacked memory after the file bytes
    binary.writeUInt32LE(flags, header + 24);
    binary.writeUInt32LE(pageSize, header + 28);
  }
  if (codeSize) {
    binary.writeUInt32LE(headerSize, 28); // Program header offset
    binary.writeUInt16LE(programHeaderSize, 42);
    binary.writeUInt16LE(truncatedDataSegment ? 2 : 1, 44);
    writeLoad(headerSize, codeOffset, codeAddress, codeSize, 5); // PF_R | PF_X
    if (truncatedDataSegment) {
      writeLoad(headerSize + programHeaderSize, codeOffset + pageSize, codeAddress + pageSize, 4, 4); // PF_R
    }
  }
  return binary;
}

function checkExecutable(bytes: Buffer) {
  const directory = mkdtempSync(join(tmpdir(), 'ogm-check-needed-'));
  try {
    const binary = join(directory, 'ogmrt');
    writeFileSync(binary, bytes, { mode: 0o755 });
    return spawnSync('sh', [check, binary], { encoding: 'utf8' });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test.each([
  ['without a loadable code segment', armExecutable(codeAddress, { codeSize: 0 }), 'no executable LOAD segment'],
  ['with an entry outside the executable segment', armExecutable(codeAddress + 0x1000), 'no executable LOAD segment'],
  [
    'with a truncated code segment',
    armExecutable(codeAddress, { availableBytes: 2 }),
    'LOAD segment extends past end of file',
  ],
  [
    'with a truncated data segment',
    armExecutable(codeAddress, { truncatedDataSegment: true }),
    'LOAD segment extends past end of file',
  ],
])('rejects an ARM executable %s', (_description, bytes, diagnostic) => {
  const result = checkExecutable(bytes);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(diagnostic);
});

test.each([
  ['ARM', codeAddress],
  ['Thumb', codeAddress | 1],
])('requires a file-backed %s entry address', (_arch, entry) => {
  const backed = checkExecutable(armExecutable(entry));
  expect(backed.status, backed.stderr).toBe(0);
  const unbacked = checkExecutable(armExecutable(entry + 4));
  expect(unbacked.status).toBe(1);
  expect(unbacked.stderr).toContain('no executable LOAD segment');
});

test('staging leaves the card unpublished when an archive appears during preparation', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ogm-stage-miyoo-'));
  try {
    const binary = join(directory, 'ogmrt');
    const bundles = join(directory, 'js');
    const wrappers = join(directory, 'bin');
    const card = join(directory, 'card');
    const archive = join(directory, 'ogm-player-miyoo-mini-0.3.0.ogmpak');
    mkdirSync(bundles);
    mkdirSync(wrappers);
    writeFileSync(binary, armExecutable(codeAddress), { mode: 0o755 });
    writeFileSync(join(bundles, 'player.js'), 'void 0;\n');
    writeFileSync(join(bundles, 'host.js'), 'void 0;\n');
    writeFileSync(
      join(wrappers, 'node'),
      '#!/bin/sh\nset -eu\n"$OGM_TEST_NODE" "$@"\nprintf competing > "$OGM_TEST_ARCHIVE"\n',
      { mode: 0o755 },
    );

    const result = spawnSync(
      'sh',
      [
        '-c',
        'export PATH="$1:$PATH" OGM_TEST_NODE="$2" OGM_TEST_ARCHIVE="$3"\nshift 3\nexec sh "$@"',
        'stage-miyoo-test',
        wrappers,
        process.execPath,
        archive,
        stage,
        '--version',
        '0.3.0',
        '--ogmrt',
        binary,
        '--js',
        bundles,
        '--out',
        card,
        '--pak',
      ],
      { encoding: 'utf8' },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('already exists');
    expect(readFileSync(archive, 'utf8')).toBe('competing');
    expect(existsSync(card)).toBe(false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
