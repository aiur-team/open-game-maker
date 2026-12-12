import { readFileSync } from 'node:fs';

const source = new URL('../../sdk/src/mini/subset.json', import.meta.url);
const subset = JSON.parse(readFileSync(source, 'utf8'));
const [errorPrefix, errorSuffix] = subset.unavailable.split('{api}');
const lists = ['canvas', 'context', 'frame', 'bitmap', 'sdk'].map(
  (surface) => `#define OGM_MINI_${surface.toUpperCase()} { ${subset[surface].map((name) => JSON.stringify(name)).join(', ')} }`,
);
const blockedGlobals = subset.blockedGlobals.map((name) => `  ${JSON.stringify(name)}, \\`);
const blockedNavigator = subset.blockedNavigator.map((name) => JSON.stringify(`navigator.${name}`));
process.stdout.write(
  [
    '/* Generated from packages/sdk/src/mini/subset.json by scripts/gen-subset.mjs. */',
    '#ifndef OGM_MINI_SUBSET_GEN_H',
    '#define OGM_MINI_SUBSET_GEN_H',
    '',
    ...lists,
    '#define OGM_MINI_BLOCKED_GLOBALS { \\',
    ...blockedGlobals,
    '}',
    `#define OGM_MINI_BLOCKED_NAVIGATOR { ${blockedNavigator.join(', ')} }`,
    `#define OGM_MINI_MAX_IMAGE_EDGE ${subset.maxImageEdge}`,
    `#define OGM_MINI_MAX_SAVE_DEPTH ${subset.maxSaveDepth}`,
    `#define OGM_MINI_UNAVAILABLE_PREFIX ${JSON.stringify(errorPrefix)}`,
    `#define OGM_MINI_UNAVAILABLE_SUFFIX ${JSON.stringify(errorSuffix)}`,
    '',
    '#endif',
    '',
  ].join('\n'),
);
