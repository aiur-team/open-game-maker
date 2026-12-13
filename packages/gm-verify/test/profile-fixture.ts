import { gameManifestSchema } from '@ogm/contracts';

export function profileManifest(api: 'canvas2d-subset' | 'webgl2' = 'canvas2d-subset') {
  return gameManifestSchema.parse({
    id: 'orbit-console',
    title: 'Orbit Console',
    sdk: '*',
    inputs: { actions: { select: 'button' } },
    presentation: { orientation: 'landscape', minLogical: { w: 320, h: 240 }, fit: 'fixed' },
    view: 'topdown',
    dimension: '2d',
    capabilities: [],
    palette: { categories: [], items: [] },
    tools: [],
    gizmos: {},
    saves: false,
    saveSchema: 1,
    overrides: { aliases: {}, retired: [] },
    portable: {
      standard: 1,
      targets: ['mini', 'handheld-linux', 'handheld-android', 'deck'],
      requires: [api],
      render: { default: { api, fit: 'integer' } },
      budgets: { mini: { bundle: 8_192, peak: 16_777_216 } },
      offlineModes: ['solo'],
    },
  });
}
