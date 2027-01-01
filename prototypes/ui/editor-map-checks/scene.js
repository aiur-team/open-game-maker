/* A small place of plain shapes of our own, so these boards need no picture of a game. Loaded after shell.js. */
const PLACE = wide
  ? { x: (WIDTH - 416) / 2 + 40, y: 250, w: 46 }
  : upright
    ? { x: 195, y: 150, w: 22 }
    : { x: 250, y: 120, w: 27 };
/** The middle of a cell on the screen. */
const spot = (x, y) => [PLACE.x + (x - y) * PLACE.w, PLACE.y + ((x + y) * PLACE.w) / 2];
const around = (x, y, grow = 1) => {
  const [left, top] = spot(x, y);
  const w = PLACE.w * grow;
  return `${left},${top - w / 2} ${left + w},${top} ${left},${top + w / 2} ${left - w},${top}`;
};
const cell = (x, y, more, grow) => `<polygon points="${around(x, y, grow)}" ${more}></polygon>`;
/** A block on a cell: its top and its two sides. `tall` in cells. */
function block(x, y, tall, [top, left, right], grow = 1) {
  const [cx, cy] = spot(x, y);
  const w = PLACE.w * grow;
  const h = PLACE.w * tall;
  return `<polygon points="${cx - w},${cy} ${cx},${cy + w / 2} ${cx},${cy + w / 2 - h} ${cx - w},${cy - h}" fill="${left}"></polygon><polygon points="${cx + w},${cy} ${cx},${cy + w / 2} ${cx},${cy + w / 2 - h} ${cx + w},${cy - h}" fill="${right}"></polygon><polygon points="${cx},${cy - w / 2 - h} ${cx + w},${cy - h} ${cx},${cy + w / 2 - h} ${cx - w},${cy - h}" fill="${top}"></polygon>`;
}
const STONE = ['#8b8fb0', '#5d607f', '#70739a'];
const WOOD = ['#b98a5a', '#7d5836', '#966b43'];

/** Somebody, feet at 0,0, about 80 high. */
const eyes = (y, gap = 7) => `<circle cx="${-gap}" cy="${y}" r="3" fill="#1d1b16"></circle><circle cx="${gap}" cy="${y}" r="3" fill="#1d1b16"></circle>`;
const shadow = '<ellipse cx="0" cy="0" rx="24" ry="9" fill="#000" opacity=".3"></ellipse>';
const goblin = (skin, coat, hat = '') =>
  `${shadow}<path d="M-18 0v-22a18 18 0 0 1 36 0v22z" fill="${coat}"></path><path d="M-15-50-38-60-20-38zM15-50 38-60 20-38z" fill="${skin}"></path><circle cx="0" cy="-48" r="20" fill="${skin}"></circle>${eyes(-50)}<path d="M-8-39h16l-4 5h-8z" fill="#1d1b16"></path>${hat}`;
const person = (hair, coat) =>
  `${shadow}<path d="M-17 0v-26a17 17 0 0 1 34 0v26z" fill="${coat}"></path><circle cx="0" cy="-52" r="19" fill="#e9b98f"></circle><path d="M-20-52a20 20 0 0 1 40 0c-8-3-12-8-14-12-6 8-16 11-26 12z" fill="${hair}"></path>${eyes(-50)}`;
const FIGURES = {
  scout: goblin('#8cc152', '#8a6a48'),
  brute: goblin('#6aa84f', '#7b4a4a', '<path d="M-20-54a20 20 0 0 1 40 0z" fill="#9aa0b8"></path>'),
  chief: goblin('#a3c957', '#5b4a86', '<path d="M-17-62v-16l9 8 8-10 8 10 9-8v16z" fill="#ffbf32"></path>'),
  hero: person('#4a3426', '#3f7fbf'),
  Kit: person('#c9692c', '#4f9a6a'),
  Ari: person('#2e2a3c', '#b6525c'),
  Kim: person('#e3c25a', '#3f7fbf'),
};
/** A figure on a cell, as a picture for a card, or with a ring. `size` is its height in px. */
const figure = (kind, x, y, size = PLACE.w * 1.9) => {
  const [left, top] = spot(x, y);
  return `<g transform="translate(${left} ${top}) scale(${size / 80})">${FIGURES[kind]}</g>`;
};
const portrait = (kind) => `<svg viewBox="-42 -88 84 98" width="100%" height="100%" aria-hidden="true" style="position:absolute;inset:0;padding:8%">${FIGURES[kind]}</svg>`;
/** The box round a figure on the screen: left, top, width, height. */
const boxOf = (x, y, size = PLACE.w * 1.9) => [spot(x, y)[0] - size * 0.52, spot(x, y)[1] - size, size * 1.04, size * 1.14];

/** A drawing over the whole screen, under everything that is pressed. */
const canvas = (inside, z = 1) =>
  `<svg class="place" style="position:absolute;inset:0;z-index:${z};pointer-events:none" width="${WIDTH}" height="${HEIGHT}" aria-hidden="true">${inside}</svg>`;

/** A courtyard: floor, two walls, a few things and whoever stands in it. */
function courtyard(people = '', { wide: across = 7, deep = 7 } = {}) {
  let out = `<rect width="${WIDTH}" height="${HEIGHT}" fill="#26402f"></rect>`;
  for (let y = 0; y < deep; y++)
    for (let x = 0; x < across; x++) out += cell(x, y, `fill="${(x + y) % 2 ? '#77795f' : '#6d6f57'}"`, 1.01);
  for (let x = 0; x < across; x++) out += block(x, -1, x % 3 === 1 ? 1.5 : 1.1, STONE, 1.01);
  for (let y = 0; y < deep; y++) out += block(-1, y, y % 3 === 1 ? 1.5 : 1.1, STONE, 1.01);
  out += block(across - 1, 0, 0.7, WOOD, 0.7) + block(0, deep - 1, 0.7, WOOD, 0.7);
  return canvas(out + people);
}
