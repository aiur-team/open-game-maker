import { fileURLToPath } from 'node:url';
import { writeCommandIndex } from '../dist/command-index.js';

await writeCommandIndex(fileURLToPath(new URL('../dist/commands/', import.meta.url)));
