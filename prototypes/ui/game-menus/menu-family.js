/* One menu family prototype (core #2155, #2156, #2161). State lives in the URL so every still is reproducible:
   ?screen=play|select|edit|edges &game=blobs|goblin &theme=light|dark &edge=current|refined &editor=1|0
   &menu=root|more|controls|a11y|credits|bug|versions|activity|access|settings &sound=1 &cog=1 &tool=<name> &zoom=2 &ui=0 */
const I = (n) => `<span class="i">${ICONS[n] || ''}</span>`;
const $ = (s) => document.querySelector(s);
const q = new URLSearchParams(location.search);

const GAMES = {
  blobs: {
    title: 'Blobs vs Blocks', k: 'var(--aqua)', ver: '14.2.0', plays: 42, cover: 'blobs.jpg', logo: 'list-blobs-logo.png',
    controls: [['Move left', '←', 'A'], ['Move right', '→', 'D'], ['Rotate', '↑', 'W'], ['Soft drop', '↓', 'S'], ['Hard drop', 'Space', '—'], ['Hold', 'C', 'Shift'], ['Pause', 'Esc', 'P']],
    credits: [
      ['KayKit Forest Nature Pack', 'https://kaylousberg.itch.io/kaykit-forest', 'CC0', 'Kay Lousberg · trees, rocks and the grove'],
      ['KayKit Character Animations', 'https://kaylousberg.itch.io/kaykit-character-animations', 'CC0', 'Kay Lousberg · rig and moves for the fighters'],
      ['Music Loops', 'https://kenney.nl/assets/music-loops', 'CC0', 'Kenney · menu and match music'],
      ['Casino Audio', 'https://kenney.nl/assets/casino-audio', 'CC0', 'Kenney · chips and stack sounds'],
      ['Impact Sounds', 'https://kenney.nl/assets/impact-sounds', 'CC0', 'Kenney · squish and land hits'],
      ['Fredoka', 'https://fonts.google.com/specimen/Fredoka', 'OFL', 'Fredoka Project Authors · type'],
    ],
  },
  goblin: {
    title: 'Goblin Cellar', k: 'var(--green)', ver: '16.0.0', plays: 19, cover: 'list-goblin-thumb.png',
    controls: [['Move up', 'W', '↑'], ['Move down', 'S', '↓'], ['Move left', 'A', '←'], ['Move right', 'D', '→'], ['Attack', 'J', 'Click'], ['Block', 'K', 'Right click'], ['Interact', 'E', 'Enter'], ['Potion', 'Q', '—'], ['Pause', 'Esc', 'P']],
    credits: [
      ['Mini Dungeon', 'https://kenney.nl/assets/mini-dungeon', 'CC0', 'Kenney · walls, floors, stairs and chests'],
      ['RPG Audio', 'https://kenney.nl/assets/rpg-audio', 'CC0', 'Kenney · footsteps, doors and loot'],
      ['Music Loops', 'https://kenney.nl/assets/music-loops', 'CC0', 'Kenney · cellar music'],
      ['Effekseer samples', 'https://effekseer.github.io/', 'CC0', 'Effekseer · sword and spell effects'],
      ['Leartes Sfx Warzone', 'https://www.fab.com/sellers/Leartes%20Studios', 'Owned', 'Leartes Studios · boss impacts'],
      ['Fredoka', 'https://fonts.google.com/specimen/Fredoka', 'OFL', 'Fredoka Project Authors · type'],
    ],
  },
  dusk: { title: 'Dusk Helm', k: 'var(--purple)', ver: '3.1.0', plays: 7, cover: 'dusk.jpg', logo: 'list-dusk-logo.png' },
  restore: { title: 'RestoreBound', k: 'var(--yellow)', ver: '1.4.0', plays: 12, cover: 'list-restore-thumb.png', logo: 'list-restore-logo.png' },
};
const ORDER = ['goblin', 'blobs', 'restore', 'dusk'];
const TOOLS = {
  activity: { label: 'Activity', icon: 'activity', k: 'var(--purple)', sub: () => '2 working' },
  versions: { label: 'Versions', icon: 'versions', k: 'var(--green)', sub: (g) => 'v' + g.ver.split('.')[0] },
  access: { label: 'Access', icon: 'person', k: 'var(--blue)', sub: () => '4 people' },
  settings: { label: 'Settings', icon: 'cog', k: 'var(--yellow)', sub: () => '' },
};
const MORE = [['controls', 'Controls', 'versus', 'var(--blue)'], ['a11y', 'Accessibility', 'solo', 'var(--aqua)'], ['credits', 'Credits', 'credits', 'var(--yellow)']];
const TITLES = { more: 'More', controls: 'Controls', a11y: 'Accessibility', credits: 'Credits', bug: 'Report a bug' };

const S = {
  screen: q.get('screen') || 'play', game: q.get('game') === 'goblin' ? 'goblin' : 'blobs',
  theme: q.get('theme') === 'dark' ? 'dark' : 'light', edge: q.get('edge') === 'refined' ? 'refined' : 'current',
  editor: q.get('editor') !== '0', stack: [], sound: q.get('sound') === '1', open: false,
  sel: q.get('sel') === 'none' ? null : (q.get('game') === 'goblin' ? 'goblin' : 'blobs'),
  cog: q.get('cog') === '1', tool: q.get('tool') || null, zoom: q.get('zoom') === '2', ui: q.get('ui') !== '0',
  vol: { music: 70, fx: 85 }, muted: false, haptics: true,
  a11y: { text: 100, motion: false, flash: false, shake: 60, fx: 100 },
  access: { Kevin: 'edit', 'Taylor Example Name': 'edit', 'QA Reviewer': 'play', 'Guest from a private invite': 'hide' },
};
if (q.get('menu')) { S.open = true; const m = q.get('menu'); S.stack = m === 'root' ? [] : (MORE.some(([k]) => k === m) ? ['more', m] : [m]); }

const land = () => matchMedia('(orientation:landscape)').matches;
const shot = (g, kind) => `assets/${g}-${kind}-${land() ? 'l' : 'p'}.png`;

/* ---------- screens ---------- */
function show() {
  document.body.dataset.theme = S.theme; document.body.dataset.edge = S.edge;
  for (const s of ['play', 'edit', 'select', 'edges']) $('#scr-' + s).classList.toggle('on', S.screen === s);
    $('#scr-play .shot').src = shot(S.game, 'play'); const ed = $('#scr-edit .shot'); ed.onerror = () => { ed.onerror = null; ed.src = shot(S.game, 'play'); }; ed.src = shot(S.game, 'edit');
  if (S.screen === 'select') renderSelect();
  if (S.screen === 'edges') renderEdges();
  renderMenu(); renderReview();
}

/* ---------- the menu panel (play and edit share it) ---------- */
function renderMenu() {
  const m = $('#menu'), ctx = S.screen;
  const on = S.open && (ctx === 'play' || ctx === 'edit');
  m.classList.toggle('on', on); $('#shade').classList.toggle('on', on);
  m.classList.toggle('wide', ctx === 'edit');
  /* PauseMenu.dc.html has its panel inside the shade, so the glass takes the shade's dark too. */
  const shade = $('#shade'), inShade = ctx === 'play' && S.theme === 'dark';
  if ((m.parentNode === shade) !== inShade) { if (inShade) shade.append(m); else shade.after(m); }
  m.classList.toggle('board', ctx === 'play'); m.classList.remove('scrolled');
  if (!on) { m.innerHTML = ''; m.style.height = ''; return; }
  const g = GAMES[S.game], view = S.stack.at(-1);
  m.setAttribute('aria-label', view ? (TITLES[view] || TOOLS[view]?.label) : g.title + ' menu');
  if (!view) {
    m.style.height = ''; m.style.minHeight = '';
    m.innerHTML = `<div class="ph"><h2>${g.title}</h2></div><div class="pb root">${ctx === 'play' ? playRoot() : editRoot(g)}${soundBlock()}</div>`;
    m.style.top = ''; m.style.maxHeight = '';
    if (!S.sound) S.rootH = m.offsetHeight;
    else { const s = m.querySelector('.sound'); s.style.transition = 'none'; s.classList.remove('on'); S.rootH = m.offsetHeight; s.classList.add('on'); void s.offsetHeight; s.style.transition = ''; }
    if (ctx === 'play') grow(m); else pin(m);
    return;
  }
  /* More, its pages, the bug report and the game tools replace the contents of the same-sized panel. */
  if (!S.rootH) { const keep = S.stack; S.stack = []; renderMenu(); S.stack = keep; }
  if (ctx === 'play') m.style.cssText = `min-height:${S.rootH}px`; else { m.style.height = S.rootH + 'px'; pin(m); }
  const back = `<button class="orb sm glass" data-act="back" aria-label="Back">${I('caretLeft')}</button>`;
  const title = TITLES[view] || TOOLS[view].label;
  m.innerHTML = `<div class="ph sub">${back}<h2>${title}</h2></div><div class="pb">${page(view, g)}</div>`;
  if (ctx === 'play') grow(m);
}
/* The panel's top edge stays put so Sound grows it downward only; the root is centred. */
function pin(m) {
  const top = Math.max(10, Math.round((innerHeight - S.rootH) / 2));
  m.style.top = top + 'px'; m.style.maxHeight = innerHeight - top - 10 + 'px';
}
/* Creator, 2026-12-22 (#3745): "expand down to show full list without scrolling". The top edge stays; it gives way only to
   a list that would not fit below it. Rows that pass under the name fade out there (#2974, #3365). */
function grow(m) {
  const body = m.querySelector('.pb'), tail = m.querySelector('.sound.on');
  m.style.maxHeight = innerHeight - 20 + 'px';
  m.style.top = Math.max(10, Math.min(Math.round((innerHeight - S.rootH) / 2), innerHeight - 10 - m.offsetHeight)) + 'px';
  const mark = () => m.classList.toggle('scrolled', body.scrollTop > 0);
  body.addEventListener('scroll', mark);
  const show = () => { if (tail) body.scrollTop += tail.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom; mark(); };
  show(); document.fonts?.ready.then(show);
}
/* The door and the pencil of PauseMenu.dc.html, whose first page this is: Play and Leave side by side (the approved
   picture of 2026-12-22, #3774: "this is the menu i expect on esc or menu button click"), and Edit filled yellow. */
const DOOR = '<svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"><g transform="scale(10.667)" stroke-width="1.8"><path d="M5 21V5l8-2v18l-8-2M5 21h11M16 8l4 4-4 4M20 12h-7"></path></g></g></svg>';
const PEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 15.5 15.5 3.5 20.5 8.5 8.5 20.5h-5zM12 7l5 5"></path></svg>';
const AGAIN = '<svg viewBox="-2 23 256 256" fill="currentColor" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"><path d="M192 72v48h-48M190 118a72 72 0 1 0 4 72"></path></g></svg>';
const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 5.5v13l11-6.5z" fill="currentColor"></path></svg>';
function playRoot() {
  return `<div class="pair"><button class="gbtn go" data-act="resume" aria-label="Resume">${PLAY}</button><button class="gbtn go leave" data-act="leave" aria-label="Leave game">${DOOR}</button></div>
  <button class="gbtn glass" data-act="restart"><span class="i">${AGAIN}</span>Restart</button>
  <div class="quiet">${quietOrbs(true)}</div>`;
}
function editRoot(g) {
  return `<button class="gbtn go" data-act="to-play">${I('play')}Play</button>
  <div class="pair"><button class="gbtn glass" data-act="restart">${I('replay')}Restart</button><button class="gbtn glass" data-act="leave">${I('signOut')}Leave</button></div>
  ${tiles(g, 'menu')}
  <div class="quiet">${quietOrbs(false)}</div>`;
}
function quietOrbs(play) {
  return `<button class="orb glass" data-act="sound" aria-label="Sound" aria-expanded="${S.sound}">${I(S.muted ? 'volumeOff' : 'volume')}</button>
  ${play && S.editor ? `<button class="orb new" data-act="to-edit" aria-label="Edit"><span class="i">${PEN}</span></button>` : ''}
  <button class="orb glass" data-act="bug" aria-label="Report a bug">${I('bug')}</button>
  <button class="orb glass" data-act="more" aria-label="More">${I('more')}</button>`;
}
function soundBlock() {
  const r = (k, icon, label) => `<label class="vol"><span class="i" aria-hidden="true">${ICONS[icon]}</span>
    <input type="range" min="0" max="100" value="${S.muted ? 0 : S.vol[k]}" data-vol="${k}" aria-label="${label}" style="--v:${S.muted ? 0 : S.vol[k]}%"></label>`;
  return `<div class="sound${S.sound ? ' on' : ''}" ${S.sound ? '' : 'aria-hidden="true" inert'}><div>
    ${r('music', 'rhythm', 'Music')}${r('fx', 'volume', 'Game effects')}
    <div class="toggles"><button class="chip glass" data-act="mute" aria-pressed="${S.muted}">${I('volumeOff')}Mute</button>
    <button class="chip glass" data-act="haptics" aria-pressed="${S.haptics}">${I('haptics')}Haptics</button></div>
  </div></div>`;
}
function page(view, g) {
  if (view === 'more') return `<div class="rows">${MORE.map(([k, t, icon, c]) =>
    `<button class="row" data-go="${k}"><span class="ic" style="--k:${c}">${I(icon)}</span><span class="grow">${t}</span><span class="chev">${ICONS.caretRight}</span></button>`).join('')}</div>`;
  if (view === 'controls') return `<div class="bhead"><span class="cap">Action</span><span class="cap">Main</span><span class="cap">Second</span></div>
    <div class="binds">${g.controls.map(([a, k1, k2], i) => `<div class="bind"><span class="n">${a}</span>
    <button class="key" data-key="${i}:0" aria-label="${a}, main key ${k1}">${k1}</button><button class="key alt" data-key="${i}:1" aria-label="${a}, second key ${k2}">${k2}</button></div>`).join('')}</div>`;
  if (view === 'a11y') {
    const sl = (k, t, min, max) => `<label class="ctl"><span>${t}</span><input type="range" min="${min}" max="${max}" value="${S.a11y[k]}" data-a11y="${k}" aria-label="${t}" style="--v:${(S.a11y[k] - min) / (max - min) * 100}%"><span class="v">${S.a11y[k]}%</span></label>`;
    const sw = (k, t) => `<div class="ctl"><span>${t}</span><button class="switch" role="switch" aria-checked="${S.a11y[k]}" data-sw="${k}" aria-label="${t}"></button></div>`;
    /* One text-size slider, shared with Settings (#2041, approved 2026-12-09), as on SettingsHierarchy (#3359, approved 2026-12-18). */
    const v = S.a11y.text, size = `<label class="ts"><span aria-hidden="true">A</span><span class="trk" style="--v:${(v - 75) / 125 * 100}%"><b></b><i></i><input type="range" min="75" max="200" step="5" value="${v}" data-a11y="text" aria-label="Text size"></span><span class="big" aria-hidden="true">A</span></label>`;
    return `${size}${sw('motion', 'Reduce motion')}${sw('flash', 'Reduce flashing')}${sl('shake', 'Screen shake', 0, 100)}${sl('fx', 'Effect intensity', 0, 100)}`;
  }
  if (view === 'credits') return `<div class="rows">${g.credits.map(([n, url, lic, s]) =>
    `<div class="credit"><span class="t"><a href="${url}" target="_blank" rel="noopener">${n}${I('link')}</a><span class="lic">${lic}</span></span><span class="s">${s}</span></div>`).join('')}</div>`;
  if (view === 'bug') return `<div class="bug"><textarea aria-label="What went wrong" placeholder="What went wrong?"></textarea>
    <div class="att"><img src="${shot(S.game, S.screen === 'edit' ? 'edit' : 'play')}" alt="Screenshot of the game"><span>Screenshot</span><button class="switch" role="switch" aria-checked="true" aria-label="Attach screenshot" data-act="noop"></button></div>
    <button class="gbtn go" data-act="send-bug">${I('send')}Send</button></div>`;
  if (TOOLS[view]) return tool(view, g, false);
  return '';
}

/* ---------- game tools: one component for the select cog and the edit menu ---------- */
function tiles(g, where) {
  return `<div class="tiles">${Object.entries(TOOLS).map(([k, t]) =>
    `<button class="tile glass" data-tool="${k}" data-where="${where}"><span class="ic" style="--k:${t.k}">${I(t.icon)}</span><span>${t.label}${t.sub(g) ? `<span class="s">${t.sub(g)}</span>` : ''}</span></button>`).join('')}</div>`;
}
function tool(name, g, withHead) {
  const hd = withHead ? `<div class="tool-hd"><button class="orb sm glass" data-act="tool-back" aria-label="Back">${I('caretLeft')}</button><h3>${TOOLS[name].label}</h3></div>` : '';
  let body = '';
  if (name === 'versions') {
    const major = +g.ver.split('.')[0];
    const vs = [[major, 'today', 'live'], [major - 1, '2 days ago', ''], [major - 2, 'Dec 3', ''], [major - 3, 'Nov 30', '']];
    body = `<div class="rows">${vs.map(([v, d, st]) => `<div class="ver"><span class="grow">v${v}${st ? '<span class="pill live">Live</span>' : ''}<span class="s">${d}</span></span>
      <button class="orb sm glass" aria-label="Play v${v}" data-act="to-play">${I('play')}</button>
      ${st ? '' : `<button class="orb sm glass" aria-label="Make v${v} live" data-act="noop">${I('rollback')}</button>`}</div>`).join('')}</div>`;
  } else if (name === 'activity') {
    const items = S.game === 'goblin'
      ? [['Shield shatter on the boss', 'work', 'Working'], ['Stairs backed against walls', 'you', 'Needs you'], ['Floating movement stick', 'work', 'Working'], ['Chest opening on floor 2', 'done', 'Done']]
      : [['Snivel on the roster', 'work', 'Working'], ['Versus board frames', 'you', 'Needs you'], ['Restore approved blob faces', 'work', 'Working'], ['Two-player join', 'done', 'Done']];
    body = `<div class="rows">${items.map(([t, c, l]) => `<div class="ver"><span class="grow">${t}</span><span class="pill ${c}">${l}</span></div>`).join('')}</div>`;
  } else if (name === 'access') {
    const ppl = Object.entries(S.access), col = ['var(--orange)', 'var(--blue)', 'var(--aqua)', 'var(--purple)'];
    body = `<div class="rows">${ppl.map(([n, r], i) => `<div class="ver"><span class="who" style="--k:${col[i]}" aria-hidden="true">${n[0]}</span><span class="grow">${n}</span>
      <span class="seg" role="group" aria-label="${n}">${[['hide', 'eyeOff', 'Hidden'], ['play', 'play', 'Can play'], ['edit', 'edit', 'Can edit']].map(([v, ic, l]) =>
        `<button aria-label="${l}" aria-pressed="${r === v}" data-role="${n}|${v}">${I(ic)}</button>`).join('')}</span></div>`).join('')}</div>`;
  } else if (name === 'settings') {
    body = `<label class="ctl"><span>Name</span><input value="${g.title}" aria-label="Game name" style="flex:1;min-width:0;height:40px;border-radius:12px;border:1px solid var(--m-edge);background:var(--m-track);padding:0 12px;outline:none"></label>
      <div class="ctl"><span>Listed in Games</span><button class="switch" role="switch" aria-checked="true" aria-label="Listed in Games" data-act="flip"></button></div>`;
  }
  return `<div class="tool">${hd}${body}</div>`;
}

/* ---------- game select ---------- */
function art(id, extra = '') {
  const g = GAMES[id];
  return `<button class="art${extra}" data-art="${id}" aria-label="${g.title}"${S.sel === id ? ' aria-expanded="true"' : ''}><img class="bg" src="assets/${g.cover}" alt="">${g.logo ? `<img class="lg" src="assets/${g.logo}" alt="">` : ''}</button>`;
}
function unit(id) {
  const g = GAMES[id];
  const cogBody = S.tool ? tool(S.tool, g, true) : tiles(g, 'select');
  return `<section class="unit sel" style="--k:${g.k}" aria-label="${g.title}">${art(id, ' hero')}
    <button class="orb sm glass x" data-act="close-game" aria-label="Close ${g.title}">${I('close')}</button>
    <div class="info"><h2>${g.title}</h2><div class="meta">v${g.ver} · ${g.plays} plays</div>
    <div class="acts"><button class="gbtn go" data-act="sel-play" data-id="${id}">${I('play')}Play</button><button class="gbtn new" data-act="sel-edit" data-id="${id}">${I('edit')}Edit</button>
    <button class="orb glass" data-act="cog" aria-label="${g.title} settings" aria-expanded="${S.cog}">${I('cog')}</button></div>
    <div class="cogx${S.cog ? ' on' : ''}" ${S.cog ? '' : 'inert'}><div>${cogBody}</div></div></div></section>`;
}
function renderSelect() {
  const list = $('#list'), side = $('#side'), keep = list.scrollTop;
  list.innerHTML = ORDER.map((id) => (id === S.sel ? unit(id) : `<div class="unit">${art(id)}</div>`)).join('');
  side.innerHTML = S.sel ? unit(S.sel) : '';
  $('#scr-select').classList.toggle('closed', !S.sel);
  list.scrollTop = keep;
  if (S.scrollToSel) { S.scrollToSel = false; const u = list.querySelector('.unit.sel'); if (u && !land()) list.scrollTop = u.offsetTop - 64; }
}

/* restrained Apple TV tilt toward the touch (#2161); off with Reduce Motion */
const still = matchMedia('(prefers-reduced-motion: reduce)');
function tilt(e) {
  if (still.matches) return;
  const a = e.target.closest?.('.art'); if (!a) return;
  if (e.pointerType === 'mouse' && e.buttons === 0 && e.type === 'pointerdown') return;
  const r = a.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
  if (x < 0 || x > 1 || y < 0 || y > 1) return untilt(a);
  a.classList.add('tilting');
  a.style.setProperty('--ry', ((x - 0.5) * 7).toFixed(2) + 'deg');
  a.style.setProperty('--rx', ((0.5 - y) * 5).toFixed(2) + 'deg');
  a.style.setProperty('--gx', (x * 100).toFixed(1) + '%'); a.style.setProperty('--gy', (y * 100).toFixed(1) + '%');
  a.style.setProperty('--glare', '1'); a.style.setProperty('--sc', '1.012');
}
function untilt(a) { if (!a) return; a.classList.remove('tilting'); for (const p of ['--rx', '--ry', '--glare', '--sc']) a.style.removeProperty(p); }
let tilted = null;
addEventListener('pointerdown', (e) => { tilted = e.target.closest?.('.art'); tilt(e); });
addEventListener('pointermove', (e) => { const a = e.target.closest?.('.art'); if (tilted && tilted !== a) untilt(tilted); tilted = a; if (a && (e.pointerType === 'mouse' || e.buttons)) tilt(e); });
for (const t of ['pointerup', 'pointercancel', 'pointerleave']) addEventListener(t, () => { untilt(tilted); tilted = null; });
document.addEventListener('pointerout', (e) => { if (e.target.closest?.('.art') && !e.relatedTarget?.closest?.('.art')) untilt(e.target.closest('.art')); });

/* ---------- edge comparison (#2156) ---------- */
function renderEdges() {
  const g = GAMES[S.game], ref = S.theme === 'dark' ? 'ios-dark.jpg' : 'ios-light.jpg';
  /* the iOS capture shows a round button over a two-button capsule: the same pair in OGM glass */
  const stack = `<button class="orb glass" aria-label="Close">${I('close')}</button>
    <span class="cap2 glass"><button aria-label="Edit">${I('edit')}</button><button aria-label="Share">${I('send')}</button></span>`;
  const kinds = [
    ['Button', `<button class="gbtn glass">${I('replay')}Restart</button>`],
    ['Card', `<div class="card glass"><img src="assets/${g.cover}" alt="${g.title}"></div>`],
    ['Menu', `<div class="mini glass"><button class="gbtn go">${I('play')}Resume</button><button class="gbtn glass">${I('signOut')}Leave</button></div>`],
  ];
  $('#scr-edges').innerHTML = `<div class="edges${S.zoom ? ' zoom2' : ''}"><img class="bgshot" src="${shot(S.game, 'play')}" alt="">
    <div class="cmp c3"><span class="cap">iOS</span><span class="cap">Current</span><span class="cap">Refined</span>
      <div class="cell ref"><img src="assets/${ref}" alt="iOS glass buttons"></div>
      <div class="cell edge-current">${stack}</div><div class="cell edge-refined">${stack}</div></div>
    ${kinds.map(([k, h]) => `<div class="cmp c2"><span class="cap">Current · ${k}</span><span class="cap">Refined · ${k}</span>
      <div class="cell edge-current">${h}</div><div class="cell edge-refined">${h}</div></div>`).join('')}</div>`;
}

/* ---------- review controls (prototype chrome) ---------- */
function renderReview() {
  const rv = $('#rv'); rv.hidden = !S.ui; if (!S.ui) return;
  $('#rv-orb').innerHTML = I('focus');
  const seg = (k, opts) => `<span class="seg">${opts.map(([v, l]) => `<button data-rv="${k}" data-v="${v}" aria-pressed="${String(S[k]) === String(v)}">${l}</button>`).join('')}</span>`;
  $('#rv-sheet').innerHTML = `<div class="line">${seg('screen', [['select', 'Select'], ['play', 'Play'], ['edit', 'Edit'], ['edges', 'Edges']])}</div>
    <div class="line">${seg('game', [['blobs', 'Blobs'], ['goblin', 'Goblin Cellar']])}${seg('theme', [['light', 'Light'], ['dark', 'Dark']])}</div>
    <div class="line">${seg('edge', [['current', 'Current edge'], ['refined', 'Refined edge']])}${seg('editor', [['true', 'Editor'], ['false', 'Player']])}${S.screen === 'edges' ? seg('zoom', [['false', '1×'], ['true', '2×']]) : ''}</div>`;
}
$('#rv-orb').addEventListener('click', () => { const on = $('#rv').classList.toggle('on'); $('#rv-orb').setAttribute('aria-expanded', on); });

/* ---------- actions ---------- */
function go(screen, extra = {}) { Object.assign(S, { screen, open: false, stack: [], sound: false }, extra); show(); }
const ACT = {
  resume: () => { S.open = false; S.stack = []; S.sound = false; renderMenu(); $('#play-orb').focus(); },
  restart: () => ACT.resume(),
  leave: () => go('select', { sel: S.game, cog: false, tool: null, scrollToSel: true }),
  'to-edit': () => go('edit'),
  'to-play': () => go('play'),
  sound: () => { S.sound = !S.sound; const m = $('#menu'); m.querySelector('[data-act=sound]').setAttribute('aria-expanded', S.sound);
    const s = m.querySelector('.sound'); s.classList.toggle('on', S.sound); s.toggleAttribute('inert', !S.sound); s.setAttribute('aria-hidden', !S.sound);
    if (S.sound) setTimeout(() => s.scrollIntoView({ block: 'nearest', behavior: still.matches ? 'auto' : 'smooth' }), 120); },
  mute: () => { S.muted = !S.muted; renderMenu(); },
  haptics: () => { S.haptics = !S.haptics; renderMenu(); },
  bug: () => { S.sound = false; S.stack = ['bug']; renderMenu(); },
  more: () => { S.sound = false; S.stack = ['more']; renderMenu(); },
  back: () => { S.stack.pop(); renderMenu(); $('#menu button')?.focus(); },
  'send-bug': () => ACT.back(),
  'close-game': () => { S.sel = null; S.cog = false; S.tool = null; renderSelect(); },
  'sel-play': (b) => go('play', { game: b.dataset.id }),
  'sel-edit': (b) => go('edit', { game: b.dataset.id }),
  cog: () => { S.cog = !S.cog; S.tool = null; renderSelect(); },
  'tool-back': () => { S.tool = null; renderSelect(); },
  flip: (b) => b.setAttribute('aria-checked', b.getAttribute('aria-checked') !== 'true'),
  noop: () => {},
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.id === 'play-orb' || b.id === 'edit-orb') { S.open = true; S.stack = []; renderMenu(); $('#menu .gbtn')?.focus({ focusVisible: false }); return; }
  if (b.dataset.act) return ACT[b.dataset.act]?.(b);
  if (b.dataset.go) { S.stack.push(b.dataset.go); return renderMenu(); }
  if (b.dataset.tool) {
    if (b.dataset.where === 'menu') { S.stack.push(b.dataset.tool); return renderMenu(); }
    S.tool = b.dataset.tool; return renderSelect();
  }
  if (b.dataset.art) { if (S.sel !== b.dataset.art) { S.sel = b.dataset.art; S.game = S.sel === 'goblin' ? 'goblin' : (S.sel === 'blobs' ? 'blobs' : S.game); S.cog = false; S.tool = null; S.scrollToSel = true; renderSelect(); } return; }
  if (b.dataset.sw) { S.a11y[b.dataset.sw] = !S.a11y[b.dataset.sw]; b.setAttribute('aria-checked', S.a11y[b.dataset.sw]); return; }
  if (b.dataset.role) { const [n, v] = b.dataset.role.split('|'); S.access[n] = v; for (const x of b.parentNode.children) x.setAttribute('aria-pressed', x === b); return; }
  if (b.dataset.key) { document.querySelectorAll('[data-listen]').forEach((x) => x.removeAttribute('data-listen')); b.dataset.listen = ''; b.dataset.was = b.textContent; b.textContent = '…'; return; }
  if (b.dataset.rv) { const k = b.dataset.rv, v = b.dataset.v; S[k] = v === 'true' ? true : v === 'false' ? false : v;
    if (k === 'screen') { S.open = false; S.stack = []; S.sound = false; if (v === 'select') { S.sel = S.game; S.scrollToSel = true; } }
    if (k === 'game' && S.screen === 'select') { S.sel = S.game; S.scrollToSel = true; }
    return show(); }
});
document.addEventListener('input', (e) => {
  const t = e.target; if (t.type !== 'range') return;
  const min = +t.min, max = +t.max; t.style.setProperty('--v', (t.value - min) / (max - min) * 100 + '%');
  if (t.dataset.vol) { S.vol[t.dataset.vol] = +t.value; if (S.muted && +t.value > 0) { S.muted = false; const c = $('#menu [data-act=mute]'); c.setAttribute('aria-pressed', false); $('#menu [data-act=sound]').innerHTML = I('volume'); } }
  if (t.dataset.a11y) { S.a11y[t.dataset.a11y] = +t.value; if (t.dataset.a11y === 'text') t.parentNode.style.setProperty('--v', t.style.getPropertyValue('--v')); else t.nextElementSibling.textContent = t.value + '%'; }
});
document.addEventListener('keydown', (e) => {
  const l = document.querySelector('[data-listen]');
  if (l) { e.preventDefault(); if (e.key !== 'Escape') l.textContent = e.key.length === 1 ? e.key.toUpperCase() : e.key.replace('Arrow', ''); else l.textContent = l.dataset.was; l.removeAttribute('data-listen'); return; }
  if (e.key !== 'Escape') return;
  if (S.open && S.stack.length) ACT.back();
  else if (S.open) ACT.resume();
  else if ((S.screen === 'play' || S.screen === 'edit')) { S.open = true; renderMenu(); }
});
$('#shade').addEventListener('click', (e) => { if (e.target === e.currentTarget && !S.stack.length) ACT.resume(); });
matchMedia('(orientation:landscape)').addEventListener('change', () => { S.rootH = 0; show(); });
show();
