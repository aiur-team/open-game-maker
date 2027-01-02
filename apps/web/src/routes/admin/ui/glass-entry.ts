import type { Entry } from './catalogue';

/** A library entry for components of `components/glass`. */
export function entry(
  id: string,
  exports: [string, ...string[]],
  rule: string,
  material: Entry['material'],
  demo: NonNullable<Entry['demo']>,
  status: Entry['status'] = 'use',
): Entry {
  return {
    id,
    name: exports.join(' + '),
    status,
    rule,
    material,
    exports,
    importLine: `import { ${exports.join(', ')} } from '../components/glass';`,
    demo,
  };
}
