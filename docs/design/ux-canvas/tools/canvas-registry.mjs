import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const tool = join(import.meta.dirname, 'canvas_registry.py');

export function readCanvas(project) {
  return JSON.parse(execFileSync('python3', [tool, '--project', project, '--export', '-'], { encoding: 'utf8' }));
}
