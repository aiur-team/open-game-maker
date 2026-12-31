const MANIFEST = {
  id: 'cellar',
  sdk: '^1.0.0',
  title: 'Goblin Cellar',
  inputs: { actions: {} },
  presentation: { orientation: 'any', minLogical: { w: 100, h: 60 }, fit: 'responsive' },
  view: 'iso',
  dimension: '3d',
  capabilities: [],
  palette: { categories: [], items: [] },
  tools: [],
  gizmos: {},
  grid: { size: 1, units: 'tile' },
  saves: false,
  overrides: { aliases: {}, retired: [] },
};

const show = (picture: string) =>
  picture.startsWith('#')
    ? `document.documentElement.style.background = '${picture}'`
    : `document.body.append(Object.assign(new Image(), { src: '/frame-bootstrap/_blob/${picture}' }))`;

/**
 * A game in the app's frame that says it is ready and shows one of the boards' pictures over the whole screen, or
 * the plain colour (`#4b4a52`) that stands in for one. With `inputs` it declares its controls, and the app draws its own on-screen controller for them.
 */
export const runningGame = (
  picture: string,
  inputs: object = MANIFEST.inputs,
  more: object = {},
): string => `<!doctype html><meta charset="utf-8"><title>Game</title>
<style>html{overflow:hidden}img{position:fixed;inset:0;width:100%;height:100%;object-fit:cover}</style>
<script>
  const app = new URL(document.referrer).origin;
  let port, id = 0;
  const envelope = (t, payload, replyTo) => JSON.stringify({ v: 1, id: 'game-' + ++id, t, payload, replyTo });
  const send = (...message) => port.postMessage(envelope(...message));
  addEventListener('message', ({ data, ports }) => {
    if (port || !ports[0] || typeof data !== 'string') return;
    port = ports[0];
    port.onmessage = ({ data }) => {
      const { t, id, payload } = JSON.parse(data);
      if (t === 'design.apply') send('design.applied', { rev: payload.rev, result: 'live' }, id);
      if (t === 'save.restore') send('save.restored', { save: payload }, id);
    };
    const manifest = ${JSON.stringify({ ...MANIFEST, inputs, ...more })};
    send('ready', { protocol: 1, manifest, marks: [], screenTracking: true, startupHold: manifest.saves, manualAutoSave: manifest.saves }, JSON.parse(data).id);
    send('load.frame', {});
  });
  const hello = () => port || (parent.postMessage(envelope('hello', { protocol: 1 }), app), setTimeout(hello, 100));
  addEventListener('DOMContentLoaded', () => {
    ${show(picture)};
    hello();
  });
</script>`;
