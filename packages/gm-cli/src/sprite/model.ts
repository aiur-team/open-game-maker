import { readFile } from 'node:fs/promises';
import { dirname, extname, isAbsolute, resolve } from 'node:path';

import { resolveContainedPath } from '../context.js';

/** Inspect glTF's actual references, not just the model card's declared file list. */
export async function inspectModel(path: string, root: string, declared: string[]): Promise<{ rigged: boolean }> {
  const bytes = await readFile(path);
  let json: unknown;
  if (extname(path).toLowerCase() === '.glb') {
    if (
      bytes.length < 20 ||
      bytes.toString('ascii', 0, 4) !== 'glTF' ||
      bytes.readUInt32LE(4) !== 2 ||
      bytes.readUInt32LE(8) !== bytes.length ||
      bytes.toString('ascii', 16, 20) !== 'JSON'
    )
      throw new Error('invalid glTF binary header');
    const size = bytes.readUInt32LE(12);
    if (20 + size > bytes.length) throw new Error('invalid glTF JSON chunk');
    json = JSON.parse(
      bytes
        .subarray(20, 20 + size)
        .toString('utf8')
        .trim(),
    );
  } else if (extname(path).toLowerCase() === '.gltf') {
    json = JSON.parse(bytes.toString('utf8'));
  } else {
    throw new Error(
      'only glTF and GLB models are supported; other formats cannot be checked for external dependencies',
    );
  }
  const uris: string[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if (key === 'uri' && typeof child === 'string') uris.push(child);
        else visit(child);
      }
    }
  };
  visit(json);
  for (const uri of uris) {
    if (uri.startsWith('data:')) {
      if (!/^data:[^,]*;base64,[A-Za-z0-9+/]*={0,2}$/.test(uri))
        throw new Error('model contains a non-embedded data URI');
      continue;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(uri) || uri.includes('?') || uri.includes('#'))
      throw new Error('remote or absolute model dependency is not allowed');
    const decoded = decodeURIComponent(uri);
    if (
      /^[a-z][a-z0-9+.-]*:/i.test(decoded) ||
      decoded.includes('?') ||
      decoded.includes('#') ||
      isAbsolute(decoded) ||
      decoded.includes('\\')
    )
      throw new Error('absolute model dependency is not allowed');
    const actual = await resolveContainedPath(root, resolve(dirname(path), decoded));
    if (!actual || !declared.includes(actual)) throw new Error('model has an undeclared external dependency');
  }
  const doc = json as { nodes?: Array<{ mesh?: number; skin?: number }>; skins?: unknown[] };
  return {
    rigged:
      Array.isArray(doc.skins) &&
      doc.skins.length > 0 &&
      (doc.nodes ?? []).some((node) => typeof node.mesh === 'number' && typeof node.skin === 'number'),
  };
}
