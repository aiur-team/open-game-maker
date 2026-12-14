#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const header = Buffer.from([0x4f, 0x47, 0x4d, 0x52, 1, 0, 0, 0]);
const recordSize = 8;
const uint32 = (value) => Number.isInteger(value) && value >= 0 && value <= 0xffff_ffff;

export function parseReplayText(text) {
  const records = [];
  for (const [line, source] of text.split(/\r?\n/u).entries()) {
    const record = source.split('#', 1)[0].trim();
    if (!record) continue;
    const fields = record.split(/\s+/u);
    if (fields.length !== 2 || fields.some((field) => !/^(?:[0-9]+|0[xX][0-9a-fA-F]+)$/u.test(field))) {
      throw new Error(`line ${line + 1}: expected <tick> <mask>`);
    }
    const [tick, mask] = fields.map(Number);
    records.push({ tick, mask });
  }
  return records;
}

function validateRecord(tick, mask, previous, index) {
  if (!uint32(tick) || !uint32(mask)) throw new Error(`record ${index}: tick and mask must be uint32`);
  if (tick <= previous) throw new Error(`record ${index} tick ${tick} not after ${previous}`);
}

export function encodeReplay(records) {
  const binary = Buffer.alloc(header.length + records.length * recordSize);
  header.copy(binary);
  let previous = -1;
  for (const [index, { tick, mask }] of records.entries()) {
    validateRecord(tick, mask, previous, index);
    const offset = header.length + index * recordSize;
    binary.writeUInt32LE(tick, offset);
    binary.writeUInt32LE(mask, offset + 4);
    previous = tick;
  }
  return binary;
}

export function decodeReplay(binary) {
  if (!binary.subarray(0, 4).equals(header.subarray(0, 4))) throw new Error('bad magic');
  if (binary.length < header.length) throw new Error('truncated header');
  if (binary.readUInt16LE(4) !== 1) throw new Error('unsupported version');
  if (binary.readUInt16LE(6) !== 0) throw new Error('unsupported header flags');
  const records = [];
  let previous = -1;
  for (let offset = header.length; offset < binary.length; offset += recordSize) {
    const index = records.length;
    if (offset + recordSize > binary.length) throw new Error(`record ${index} truncated`);
    const tick = binary.readUInt32LE(offset);
    const mask = binary.readUInt32LE(offset + 4);
    validateRecord(tick, mask, previous, index);
    records.push({ tick, mask });
    previous = tick;
  }
  return records;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const [command, input, output] = process.argv.slice(2);
    if (process.argv.length !== 5 || !['txt2bin', 'bin2txt'].includes(command)) {
      throw new Error('usage: replay.mjs <txt2bin|bin2txt> <input> <output>');
    }
    const contents =
      command === 'txt2bin'
        ? encodeReplay(parseReplayText(readFileSync(input, 'utf8')))
        : decodeReplay(readFileSync(input))
            .map(({ tick, mask }) => `${tick} ${mask}\n`)
            .join('');
    writeFileSync(output, contents);
  } catch (error) {
    process.stderr.write(`ogmrt: replay: ${error.message}\n`);
    process.exitCode = 1;
  }
}
