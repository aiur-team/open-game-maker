// Prints the paths whose change makes a pull request run the browser tests (#2220): every workspace package with a
// `test:browser` script, the workspace packages it depends on, and the shared inputs below. Derived from the
// workspace so a new browser suite or dependency is covered without editing ci.yml.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(process.argv[2] ?? '.');

// The web system tests build and start the API from source, so it is a browser input without being a dependency.
const sharedPaths = ['services/api/', 'scripts/test/', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', '.github/workflows/', '.github/scripts/'];

function workspaceDirs() {
  const yaml = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8');
  const block = yaml.match(/^packages:\n((?:[ \t]+.*\n?)*)/m)?.[1] ?? '';
  const globs = [...block.matchAll(/^\s+-\s+['"]?([^'"\s]+)['"]?/gm)].map((match) => match[1]);
  const dirs = [];
  for (const glob of globs) {
    if (!glob.endsWith('/*') || glob.slice(0, -2).includes('*')) {
      throw new Error(`unsupported workspace glob: ${glob}`);
    }
    const parent = glob.slice(0, -2);
    if (!existsSync(join(root, parent))) continue;
    for (const entry of readdirSync(join(root, parent), { withFileTypes: true })) {
      if (entry.isDirectory() && existsSync(join(root, parent, entry.name, 'package.json'))) {
        dirs.push(`${parent}/${entry.name}`);
      }
    }
  }
  return dirs;
}

const packages = new Map();
for (const dir of workspaceDirs()) {
  const manifest = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8'));
  if (manifest.name) packages.set(manifest.name, { dir, manifest });
}

const selected = new Set();
function include(name) {
  if (selected.has(name)) return;
  selected.add(name);
  const { manifest } = packages.get(name);
  const deps = { ...manifest.dependencies, ...manifest.devDependencies, ...manifest.peerDependencies };
  for (const dep of Object.keys(deps)) {
    if (packages.has(dep)) include(dep);
  }
}
for (const [name, { manifest }] of packages) {
  if (manifest.scripts?.['test:browser']) include(name);
}

const paths = [...selected].map((name) => `${packages.get(name).dir}/`).sort();
process.stdout.write([...paths, ...sharedPaths].join('\n') + '\n');
