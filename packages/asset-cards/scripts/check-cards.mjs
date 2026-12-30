#!/usr/bin/env node
// Reads every card as the index build does, without the slow index: a card that the schema refuses is named in minutes.
import { stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import process from 'node:process';

import { cardFiles, parseCardFiles, resolveIndexCards } from '../dist/build.js';

const root = resolve(process.argv.slice(2).find((argument) => argument !== '--') ?? '');
const packs = await stat(join(root, 'packs')).catch(() => null);
if (!packs?.isDirectory()) throw new Error(`asset root must contain an existing packs directory: ${join(root, 'packs')}`);
const parsed = await parseCardFiles(root, await cardFiles(root));
await resolveIndexCards(parsed.valid, parsed.roots, parsed.errors);
for (const error of parsed.errors) process.stderr.write(`invalid card ${error.path}: ${error.errors.join('; ')}\n`);
process.stdout.write(`${parsed.valid.length + parsed.soundSets.length} cards read, ${parsed.errors.length} invalid\n`);
if (parsed.errors.length) process.exitCode = 1;
