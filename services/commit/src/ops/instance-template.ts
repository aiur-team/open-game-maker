import { normalizeGameSlug } from '../paths.js';
import type { TemplateFile } from '../template-source.js';

const DEPENDENCY_SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const;
const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;

export type InstanceCorePackage = { file: string; version: string; integrity: string; bytes: number };
export type InstanceCorePin = { sha: string; packages: Record<string, InstanceCorePackage> };

function object(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`${label} must be an object`);
  return value as Record<string, unknown>;
}

function readObject(text: string, label: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${label} must be valid JSON`);
  }
  return object(parsed, label);
}

function isSha512(value: unknown): value is string {
  if (typeof value !== 'string' || !/^sha512-[a-zA-Z0-9+/]{86}==$/u.test(value)) return false;
  const digest = value.slice('sha512-'.length);
  return Buffer.from(digest, 'base64').toString('base64') === digest;
}

export function readInstanceCorePin(corePinText: string): InstanceCorePin {
  const pin = readObject(corePinText, 'vendor/core.json');
  if (pin.v !== 1) throw new Error('unsupported instance core pin version');
  const core = object(pin.core, 'core pin');
  if (typeof core.sha !== 'string' || !/^[0-9a-f]{40}$/iu.test(core.sha)) {
    throw new Error('core.sha must be a 40-character commit id');
  }
  const sha = core.sha.toLowerCase();
  const short = sha.slice(0, 12);
  const inventory = object(core.packages, 'core.packages');
  const packages: Record<string, InstanceCorePackage> = {};
  if (Object.keys(inventory).length === 0) throw new Error('instance core pin has no packages');
  for (const [name, value] of Object.entries(inventory)) {
    if (!/^(?:@gm|@ogm)\/[a-z0-9][a-z0-9._-]*$/u.test(name)) throw new Error('invalid core package name');
    const { file, version, integrity, bytes } = object(value, `core.packages.${name}`);
    const archive = `${name.slice(1).replace('/', '-')}.tgz`;
    if (
      file !== `vendor/core/${short}/${archive}` ||
      typeof version !== 'string' ||
      !/^\d+\.\d+\.\d+-(?:[0-9A-Za-z.-]+\.)?core\.(?:g(?=0\d{11}$))?[0-9a-f]{12}$/u.test(version) ||
      !version.endsWith(`core.${/^0\d{11}$/u.test(short) ? 'g' : ''}${short}`)
    ) {
      throw new Error(`instance core archive for ${name} does not match core.sha`);
    }
    if (
      !isSha512(integrity) ||
      typeof bytes !== 'number' ||
      !Number.isSafeInteger(bytes) ||
      bytes <= 0 ||
      bytes > MAX_ARCHIVE_BYTES
    ) {
      throw new Error(`instance core archive for ${name} has invalid integrity or size`);
    }
    packages[name] = { file, version, integrity, bytes };
  }
  return { sha, packages };
}

function pinDependencies(manifest: Record<string, unknown>, pin: InstanceCorePin): void {
  for (const section of DEPENDENCY_SECTIONS) {
    if (manifest[section] === undefined) continue;
    const dependencies = object(manifest[section], section);
    for (const [name, specifier] of Object.entries(dependencies)) {
      if (typeof specifier !== 'string') throw new Error(`${section}.${name} must be a dependency specifier`);
      if (!specifier.startsWith('workspace:')) continue;
      const entry = pin.packages[name];
      if (!Object.hasOwn(pin.packages, name) || !entry) {
        throw new Error(`instance core pin does not provide ${name}`);
      }
      dependencies[name] = `file:../../${entry.file}`;
    }
  }
}

function withoutCoreReferences(text: string): string {
  const config = readObject(text, 'tsconfig.json');
  if (!Array.isArray(config.references)) return text;
  const references = config.references.filter((value: unknown) => {
    const reference = object(value, 'tsconfig project reference');
    return (
      typeof reference.path !== 'string' ||
      !/^\.\.\/\.\.\/packages\/(contracts|iframe-bridge|sdk)$/u.test(reference.path)
    );
  });
  if (references.length === 0) delete config.references;
  else config.references = references;
  return `${JSON.stringify(config, null, 2)}\n`;
}

/** The core templates link workspace sources. Instance games use the destination repository's immutable core archives. */
export function prepareInstanceTemplate(files: TemplateFile[], slug: string, pin: InstanceCorePin): TemplateFile[] {
  return files.map((file) => {
    if (file.path === 'package.json') {
      const manifest = readObject(file.content, 'package.json');
      manifest.name = `@game/${normalizeGameSlug(slug)}`;
      pinDependencies(manifest, pin);
      return { ...file, content: `${JSON.stringify(manifest, null, 2)}\n` };
    }
    if (file.path === 'tsconfig.json') return { ...file, content: withoutCoreReferences(file.content) };
    return file;
  });
}
