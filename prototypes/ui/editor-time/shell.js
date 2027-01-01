/* The approved Editor v2 shell (V2CellarArena, its Landscape and Desktop, V2PlacePlay, V2SettingsArena), drawn at the
   four sizes, with the panel's content left open. Copied into every editor-* folder, so each keeps its own approval.
   ?layout=ipad|sideways|phone|computer fixes the size; without it the window decides, as in the app.
   ?state= is the board's own; &end scrolls the panel to its last rows, &long uses long German names. */
const LINES = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  play: '<path d="M8 5.5v13l11-6.5z"/>',
  editMode: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  sound: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  select: '<path d="M5 3l14 8-6 2-2 6z"/>',
  hand: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12"/><path d="M11 11.5V4a1.5 1.5 0 0 1 3 0v8"/><path d="M14 11.5V5.5a1.5 1.5 0 0 1 3 0V13"/><path d="M17 10.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-2a6 6 0 0 1-5-2.7L4.3 14.4a1.5 1.5 0 0 1 2.4-1.8L8 14"/>',
  trash: '<path d="M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  edit: '<path d="M11 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-6"/><path d="M18 3l3 3-9 9H9v-3z"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  up: '<path d="M6 15l6-6 6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  left: '<path d="M15 18l-6-6 6-6"/>',
  right: '<path d="M9 18l6-6-6-6"/>',
  crumb: '<path d="M9 5l7 7-7 7"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  move: '<path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>',
  turn: '<path d="M20 12a8 8 0 1 1-2.3-5.7"/><path d="M20 4v5h-5"/>',
  message: '<path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H10l-5 4v-4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/>',
  more: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><path d="M16.5 13.5v6M13.5 16.5h6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>',
  sliders: '<path d="M4 6h5m4 0h7M4 12h9m4 0h3M4 18h2m4 0h10M9 4v4m8 2v4m-7 2v4"/>',
  duplicate: '<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  cloud: '<path d="M7 18a4 4 0 0 1-.5-7.97A6 6 0 0 1 18 9.5 4.3 4.3 0 0 1 17.5 18z"/>',
  rain: '<path d="M7 14a4 4 0 0 1-.5-7.97A6 6 0 0 1 18 5.5 4.3 4.3 0 0 1 17.5 14z"/><path d="M8 17.5l-1 3M12.5 17.5l-1 3M17 17.5l-1 3"/>',
  bulb: '<path d="M9 17c0-2-3-3.5-3-7a6 6 0 0 1 12 0c0 3.5-3 5-3 7zM9.5 20.5h5"/>',
  focus: '<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><circle cx="12" cy="12" r="3"/>',
  leaf: '<path d="M5 19C5 9 11 5 20 4c0 9-4 15-13 14M5 21c1-6 4-9 9-11"/>',
  split: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M12 3v18"/><path d="M15 9h2.5M15 12h2.5M15 15h2.5"/>',
  drag: '<path d="M9 6l-6 6 6 6M15 6l6 6-6 6"/>',
  /* new in these drawings */
  several: '<path d="M4 3l11.5 6.5-5 1.7-1.7 5z"/><path d="M18 14v7M14.5 17.5h7"/>',
  lock: '<rect x="5" y="11" width="14" height="9.5" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="11" width="14" height="9.5" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 7.7-1.5"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  step: '<path d="M6 5.5v13l9-6.5zM18.5 5.5v13"/>',
  again: '<path d="M4 12a8 8 0 1 1 2.3 5.7"/><path d="M4 20v-5h5"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',
  bars: '<path d="M5 10v4M9.7 6v12M14.3 8.5v7M19 5v14"/>',
  safe: '<path d="M12 3l7.5 2.6V11c0 4.7-3 8.1-7.5 10-4.5-1.9-7.5-5.3-7.5-10V5.6z"/><path d="M12 15.3l-2.9-2.8a1.85 1.85 0 0 1 2.9-2.3 1.85 1.85 0 0 1 2.9 2.3z"/>',
  still: '<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5"/>',
  unseen: '<path d="M10.6 6.2A9.6 9.6 0 0 1 12 6c5.5 0 9 6 9 6a16 16 0 0 1-2.7 3.3M6.3 7.7A15.5 15.5 0 0 0 3 12s3.5 6 9 6a9 9 0 0 0 4-.9"/><path d="M10 10a2.8 2.8 0 0 0 4 4M4 4l16 16"/>',
};
/* The point button, drawn as editor-chat-shows draws it (Kevin's thumbs up, 2027-01-01). */
LINES.point = '<path d="M10 13.500V7a1.700 1.700 0 0 1 3.400 0v4.500l4.300 1a2.300 2.300 0 0 1 1.700 2.800l-.8 3.400A3 3 0 0 1 15.700 21h-2.600a3.500 3.500 0 0 1-2.800-1.400l-3.600-4.800a1.600 1.600 0 0 1 2.400-2.100z"/><path d="M7.300 8.500a4.500 4.500 0 1 1 8.800 0"/>';
const icon = (name, size = 20, stroke = 2) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${LINES[name]}</svg>`;

const query = new URLSearchParams(location.search);
const SIZES = { ipad: [1180, 820], sideways: [844, 390], phone: [390, 844], computer: [1440, 900] };
const fixed = SIZES[query.get('layout')];
const [WIDTH, HEIGHT] = fixed ?? [innerWidth, innerHeight];
const wide = WIDTH >= 1024;
const upright = !wide && HEIGHT > WIDTH;
const state = query.get('state');

const round = (name, label, more = '') => `<button class="gb round" aria-label="${label}" ${more}>${icon(name, 18)}</button>`;

function topBar(playing, category = 'Arena') {
  const small = wide || upright ? '' : ' sm';
  const tile = (src, label, on) =>
    `<button class="ctile shot" aria-pressed="${on}" aria-label="${label}"><img src="assets/${src}" alt=""></button>`;
  const categories = `<nav class="catnav pane" aria-label="Categories">${tile('cat-gc-arena.jpg', 'Arena', category === 'Arena')}${tile('cat-gc-map.jpg', 'Map', false)}<button class="ctile" aria-pressed="${category === 'Sound'}" aria-label="Sound">${icon('sound', 22)}</button><button class="navx" aria-label="Collapse the categories">${icon('left', 18)}</button></nav>`;
  const steps = `<button class="orb sm" aria-label="Undo">${icon('undo')}</button><button class="orb sm" aria-label="Redo">${icon('redo')}</button>`;
  const gap = '<div class="sp"></div>';
  const start = `<button class="orb${small}" aria-label="Games">${icon('back')}</button><div class="seg mode" role="group" aria-label="Mode"><button aria-pressed="${playing}" aria-label="Play">${icon('play')}</button><button aria-pressed="${!playing}" aria-label="Edit">${icon('editMode')}</button></div>`;
  const end = `<a class="res top48" href="#" aria-label="Minerals 62 percent, Gas 40 percent"><img src="assets/minerals.svg" alt=""><img src="assets/gas.svg" alt="">51</a><button class="orb" aria-label="Menu, 1 needs you">${icon('menu', 22)}<span class="dot">1</span></button>`;
  const name = wide ? '<span class="nm">Goblin Cellar</span>' : '';
  const inside = upright || playing ? '' : categories;
  const row = `<div class="r">${start}${name}${inside}${gap}${upright || playing ? '' : steps}${end}</div>`;
  const second = upright && !playing ? `<div class="r">${categories}${gap}${steps}</div>` : '';
  return `<div class="ctop"${wide || upright ? '' : ' style="padding:8px 10px 0"'}>${row}${second}</div>`;
}

/** `tool` is the one in the hand; `several` is Select pressed twice: each tap adds or takes away. */
function toolNav(open, { tool: held = 'select', several = false } = {}) {
  const [top, left] = wide ? [96, 16] : upright ? [132, 10] : [60, 8];
  const names = { select: several ? 'Select several' : 'Select', hand: 'Hand', trash: 'Trash', edit: 'Edit' };
  const drawn = (name) => (name === 'select' && several ? 'several' : name);
  if (!open)
    return `<button class="orb tools${several ? ' adding' : ''}" style="top:${top}px;left:${left}px" aria-label="${names[held]} tool, show the tools">${icon(drawn(held), 22)}</button>`;
  const tool = (name) =>
    `<button class="pick" aria-label="${names[name]}" aria-pressed="${name === held}">${icon(drawn(name), 22)}</button>`;
  return `<nav class="picks pane tools" style="top:${top}px;left:${left}px" aria-label="Tools">${Object.keys(names).map(tool).join('')}<button class="navx" aria-label="Collapse the tools">${icon('up', 18)}</button></nav>`;
}

/** The one message box. `chips`: [{ name, img?, picture? }], in the box's own row above the words. */
function messageBox(chips = []) {
  const chip = ({ name, img, picture }) =>
    `<span class="chip${img ? '' : ' words'}">${img ? `<img src="assets/${img}" alt=""${picture ? ' class="view"' : ''}>` : ''}<span>${name}</span><button aria-label="Remove ${name}">${icon('close', 14)}</button></span>`;
  const row = chips.length ? `<div class="chips">${chips.map(chip).join('')}</div>` : '';
  return `<div class="cwrap rim"><div class="cin"><div class="cbox pane">${row}<div class="crow"><button class="orb sm plus" aria-label="Attach">${icon('plus', 18, 2.2)}</button><button class="orb sm point" aria-label="Point at something" aria-pressed="false">${icon('point', 20)}</button><input class="in" type="text" aria-label="Message" placeholder="Ask for a change"><button class="orb sm mic" aria-label="Voice" aria-pressed="false">${icon('mic', 18)}</button></div></div></div></div>`;
}

const CHIPS = ['Monsters', 'Items', 'Environment', 'Mechanics'];

/** The panel's head: where you are, search and fold, then the chips with the gear. `open` is a chip's name or Settings. */
function panelHead({ open, chips = CHIPS, root = 'Arena', bare = false }) {
  const crumb = (label, here) =>
    `<button class="ab-crumb" aria-current="${here ? 'page' : 'false'}">${label}</button>`;
  const sep = icon('crumb', 14, 2.4).replace('<svg', '<svg class="sep"');
  const facets = chips.map((name) => `<button class="gb" aria-pressed="${name === open}">${name}</button>`).join('');
  return `<div class="ab-navrow"><nav class="ab-crumbs" aria-label="Breadcrumbs">${crumb(root, false)}${sep}${crumb(open, true)}</nav><div class="ab-tools">${bare ? '' : round('search', 'Search assets')}${round(upright ? 'down' : 'right', 'Collapse the panel')}</div></div>${bare ? '' : `<div class="chiprow" role="group" aria-label="Subcategories"><div class="ab-facets">${facets}</div>${round('gear', 'Settings', `aria-pressed="${open === 'Settings'}"`)}</div>`}`;
}

/** The approved panel frame: the drawer on an upright phone, else the right panel. `width` is a sideways phone's. */
function panel(inside, { chips = 0, width = 340, playing = false, label = 'Catalogue' } = {}) {
  const extra = chips ? 40 : 0;
  if (upright)
    return `<section class="pane strong drawer" aria-label="${label}"><div class="grab" aria-hidden="true"></div>${inside}</section>`;
  const place = wide
    ? `right:16px;top:84px;max-height:${HEIGHT - 168 - extra}px;width:${playing ? 340 : 400}px`
    : `right:8px;top:62px;${playing ? 'max-height:256px' : `bottom:${72 + extra}px`};width:${width}px`;
  return `<section class="pane strong rp" style="${place}" aria-label="${label}">${inside}</section>`;
}

/** One screen. `section` is a panel() or nothing; `over` is what stands on the game. */
function screen({ playing = false, tools = !upright, section = '', chips = [], over = '', category, hand, look = '' }) {
  const picture = wide
    ? `<img class="bg" src="assets/gc-desktop.jpg" alt="" style="${look}">`
    : upright
      ? `<img class="bg" src="assets/scene-390x844.jpg" alt="" style="${look}">`
      : `<img class="bg" src="assets/scene-844x390.jpg" alt="" style="width:1044px;left:-200px;${look}">`;
  const box = messageBox(chips);
  const edge = wide ? 16 : 8;
  const bottom = upright
    ? `<div class="stack">${section}${box}</div>`
    : `${section}<div class="chat" style="left:${edge}px;right:${edge}px;bottom:${wide ? 16 : 10}px">${box}</div>`;
  document.body.innerHTML = `<div class="g ev cat" style="width:${WIDTH}px;height:${HEIGHT}px;font-family:var(--body)">${picture}${over}${topBar(playing, category)}${playing ? '' : toolNav(tools, hand)}${bottom}</div>`;
  if (query.has('end')) document.querySelector('.scr').scrollTop = 9999;
}

/** Things on the game, as V2PlaceDrop draws them: { img, at: [left, top, size], ring, badge, handles, fade }. */
const placed = ({ img, at: [left, top, size], ring, badge, handles, fade }) => {
  const middle = size / 2 - 10;
  const hold = handles
    ? `<button class="hdl" style="left:-30px;top:${middle}px" aria-label="Move">${icon('move', 18)}</button><button class="hdl" style="right:-30px;top:${middle}px" aria-label="Rotate">${icon('turn', 18)}</button><button class="hdl msg" style="right:-30px;top:-6px" aria-label="Attach to the chat">${icon('message', 18)}</button>`
    : '';
  return `<div class="ent" style="left:${left}px;top:${top}px;width:${size}px;height:${size}px">${ring ? `<span class="selring ${ring === true ? '' : ring}"></span>` : ''}<img src="assets/${img}" alt=""${fade ? ' style="opacity:.45"' : ''}>${badge ? `<span class="mark">${badge}</span>` : ''}${hold}</div>`;
};
/** Cards of the panel, in the approved grid. */
const card = (name, img) =>
  `<div class="ab-cell"><button class="tile ab-asset" aria-pressed="false" aria-label="${name}"><span class="im"><img src="assets/${img}" class="mdl" alt=""></span><span class="nm">${name}</span></button></div>`;
const goblinCards = () => card('Goblin Scout', 'goblin-scout.png') + card('Goblin Brute', 'goblin-brute.png') + card('Goblin Chief', 'goblin-chief.png');
/** − value + , each 44 px, as V2PlaceEdit draws them. */
const stepper = (label, value, off = '') =>
  `<span class="stepper"><button aria-label="${label} less" ${off}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 12h12"></path></svg></button><b>${value}</b><button aria-label="${label} more" ${off}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 6v12M6 12h12"></path></svg></button></span>`;

/** On a phone on its side the panel is low, so a still scrolls to what it is about. */
function reveal(what) {
  const box = document.querySelector('.scr');
  if (!wide && !upright && box) box.scrollTop += document.querySelector(what).getBoundingClientRect().top - box.getBoundingClientRect().top;
}

/* The rows of a list of settings (V2SettingsArena), as the app's GlassDevControl draws them: a changed one has its reset. */
const reset = (label) =>
  `<button class="mini-reset" aria-label="Reset ${label}">${icon('undo', 16, 2.4)}</button>`;
/** When a change shows, if not at once: the game's own word, under the setting's name. */
const named = (label, { when, mark } = {}) =>
  `<span class="n">${mark ? icon(mark, 18) : ''}<span class="name"><span class="w">${label}</span>${when ? `<small>${when}</small>` : ''}</span></span>`;
const slider = (label, value, at, { changed, held, ...more } = {}) =>
  `<div class="ctl${changed ? ' chg' : ''}${held ? ' was' : ''}">${named(label, more)}<div class="slider"><div class="track" role="slider" aria-label="${label}" aria-valuenow="${value}" tabindex="0"><b style="width:${at}%"></b><i style="left:${at}%"></i></div></div><span class="v">${value}</span>${changed && !held ? reset(label) : ''}</div>`;
const toggle = (label, on, more) =>
  `<div class="ctl sw">${named(label, more)}<button class="switch" role="switch" aria-checked="${on}" aria-label="${label}"></button></div>`;
const button = (label, { tone = 'ghost', more = '' } = {}) => `<button class="btn ${tone} sm" ${more}>${label}</button>`;
/** The name of what is about to be kept, at the top of the panel, where no keyboard covers it. */
const nameField = (label, value) =>
  `<div class="naming"><input class="input" type="text" aria-label="${label}" value="${value}">${button('Save', { tone: 'go' })}${round('close', 'Cancel')}</div>`;
const pair = (...buttons) => `<div class="two">${buttons.join('')}</div>`;
const heading = (label) => `<div class="grp-hd"><span class="cap">${label}</span></div>`;
const list = (...rows) => `<div class="scr"><div class="set">${rows.join('')}</div></div>`;

/** Goblin Cellar's hero settings. */
const LONG = query.has('long');
if (LONG) document.documentElement.lang = 'de';
const hero = ({ hearts = 5, taken = 100, heals = 3, shield = 5, held = false } = {}) => {
  const row = (label, now, normal, unit, spot) => {
    const shown = held ? normal : now;
    return slider(label, `${shown}${unit}`, spot(shown), { held, changed: now !== normal });
  };
  return [
    row(LONG ? 'Lebenspunkte des Helden' : 'Hearts', hearts, 5, '', (n) => ((n - 1) / 7) * 100),
    row(LONG ? 'Schadensverringerung' : 'Damage taken', taken, 100, '%', (n) => ((n - 25) / 175) * 100),
    row('Potion heals', heals, 3, '', (n) => ((n - 1) / 7) * 100),
    row('Shield holds', shield, 5, '', (n) => ((n - 3) / 7) * 100),
  ];
};
/** The last rows of the arena's gear. */
const layoutButtons = () => pair(button('Reset layout'), button('Clear all')) + pair(button('Load layout'), button('Save layout'));
const compare = (holding = false, off = '') =>
  `<button class="btn ghost sm${holding ? ' holding' : ''}" aria-pressed="${holding}" ${off}>Compare</button>`;
/** Revert, Compare (held) and Save as default. With nothing changed they are off. */
const saveButtons = ({ changed = true, holding = false } = {}) => {
  const off = changed ? '' : 'disabled';
  return `<div class="three">${button('Revert', { more: off })}${compare(holding, off)}${button('Save as default', { tone: 'go', more: off })}</div>`;
};
