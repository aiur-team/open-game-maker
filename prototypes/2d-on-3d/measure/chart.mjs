/*
 * A measuring chart, like a printer's test page, put into a copy of both builds: the starter level has only plain
 * rectangles, and those can't show whether small pixels stay sharp. It is black and white on purpose, so any grey in the
 * picture is blur. It is in no build but the ones of this measurement.
 */
const draw = `
const chartCanvas = () => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const context = canvas.getContext('2d');
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const [tileX, tileY] = [x >> 6, y >> 6];
    const kind = (tileX + tileY) % 4;
    const noise = ((x * 7919 + y * 104729) ^ ((x * y) << 3)) & 4;
    const isWhite = kind === 0 ? (x + y) & 1 : kind === 1 ? x & 1 : kind === 2 ? noise : ((x >> 1) + (y >> 1)) & 1;
    context.fillStyle = isWhite ? '#ffffff' : '#000000';
    context.fillRect(x, y, 1, 1);
  }
  return canvas;
};
`;
/** Where the chart stands in the level: its left edge, its top and its size, in level pixels. */
export const CHART = { left: 560, top: 40, size: 256 };
const middle = CHART.left + CHART.size / 2;

const into = [
  {
    file: '/game-2d/src/scenes/Level.ts',
    at: '    this.startViews = ',
    code: `this.textures.addCanvas('chart', chartCanvas()); this.add.image(${middle}, ${CHART.top + CHART.size / 2}, 'chart');\n`,
  },
  {
    file: '/2d-on-3d/src/level-view.ts',
    at: '  return {\n    scene,',
    code: `{ const map = new ChartTexture(chartCanvas()); map.colorSpace = 'srgb'; map.magFilter = map.minFilter = ${1003}; map.generateMipmaps = false;
      const chart = new Mesh(new BoxGeometry(${CHART.size}, ${CHART.size}, 1), new MeshBasicMaterial({ map }));
      chart.position.set(${middle}, ${-(CHART.top + CHART.size / 2)}, 0); scene.add(chart); }\n`,
    head: `import { CanvasTexture as ChartTexture } from 'three';\n`,
  },
];

export const withChart = {
  name: 'measuring-chart',
  enforce: 'pre',
  transform(source, id) {
    const change = into.find(({ file }) => id.endsWith(file));
    if (!change) return null;
    if (source.split(change.at).length !== 2) throw new Error(`no single place for the chart in ${id}`);
    return (change.head ?? '') + draw + source.replace(change.at, () => change.code + change.at);
  },
};
