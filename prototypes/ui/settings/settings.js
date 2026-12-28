/* Settings redesign (core #2041) on the menu-family base. Adds full pages and refines the game tools.
   ?screen=settings|resources|activity|chat (pages) &state=full|idle|error (activity) &edit=name (settings)
   &menu=start (Game Options at the start of an Endless run) &tool=versions|activity|access&open=<main|v13|order|done|other> (row expanded in place)
   &vis=private|soon|live (Versions visibility). Base params from menu-family.js still apply. */
const PAGES_SET = ['settings', 'resources', 'activity', 'chat'];
document.addEventListener('DOMContentLoaded', show);
PAGES.push(...PAGES_SET);
Object.assign(S, {
  state: q.get('state') || 'full', editName: q.get('edit') === 'name', name: 'Kevin',
  vopen: q.get('open') || null, vis: 'family', read: true,
  opt: { style: 'blobs', level: 1 },
});
if (q.get('menu') === 'start') { S.open = true; S.stack = ['start']; }
TITLES.start = 'Endless';
const back = (to) => `<button class="orb glass" data-act="pg-back" data-to="${to}" aria-label="Back">${I('caretLeft')}</button>`;

function renderPage() {
  const el = $('#scr-page');
  const body = { settings: pageSettings, resources: pageResources, activity: pageActivity, chat: pageChat }[S.screen]();
  el.innerHTML = `<div class="glows" aria-hidden="true"><i></i><i></i><i></i><i></i></div>${body}`;
  if (S.editName) { const i = el.querySelector('.namef input'); i?.focus(); i?.setSelectionRange(i.value.length, i.value.length); }
}
const head = (t, to = 'select', end = '') => `<header class="pg-hd">${back(to)}<h1>${t}</h1>${end}</header>`;

/* one text-size slider, shared with in-game Accessibility */
function textSize() {
  const v = S.a11y.text, pct = (v - 80) / 80 * 100;
  return `<label class="tsz"><span class="a" aria-hidden="true">A</span><input type="range" min="80" max="160" step="10" value="${v}" data-a11y="text" aria-label="Text size" style="--v:${pct}%"><span class="a big" aria-hidden="true">A</span></label>`;
}

/* ---------- conversation: Talk live and Read replies aloud are composer actions, not settings ---------- */
function pageChat() {
  const g = GAMES[S.game];
  return `${head(g.title, 'select')}<div class="pg-body" style="min-height:calc(100% - 70px);justify-content:flex-end">
    <div class="chat">
      <div class="bubble me">Make the blobs stick together again when they touch.</div>
      <div class="bubble">Restoring the approved faces and the joins from v12. I'll send a clip when it plays.</div>
    </div>
    <div class="chatbar glass">
      <button class="orb sm glass" aria-label="Attach files">${I('paperclip')}</button>
      <span class="field">Message</span>
      <button class="orb sm glass" data-act="read" aria-label="Read replies aloud" aria-pressed="${S.read}">${I(S.read ? 'soundOn' : 'soundOff')}</button>
      <button class="orb sm glass" aria-label="Hold to talk">${I('mic')}</button>
      <button class="orb sm glass" aria-label="Talk live">${I('speak')}</button>
      <button class="orb sm glass ok" aria-label="Send">${I('send')}</button>
    </div></div>`;
}
ACT.read = () => { S.read = !S.read; renderPage(); };
ACT['pg-back'] = (b) => go(b.dataset.to || 'select', b.dataset.to === 'settings' || !b.dataset.to || b.dataset.to === 'select' ? { sel: S.game, cog: false, tool: null } : {});

/* ---------- Settings: one level, rows on the page ground, no card-in-card ---------- */
function pageSettings() {
  const nm = S.editName
    ? `<span class="namef"><input value="Kevin Longer-Surname" aria-label="Name"><button class="orb glass ok" data-act="name-ok" aria-label="Save name">${I('check')}</button></span>`
    : `<span class="namef"><input value="${S.name}" aria-label="Name" data-act-focus="name"></span>`;
  return `${head('Settings', 'select')}<div class="pg-body two"><div class="col">
    <div class="me"><span class="av" style="--k:var(--purple)" aria-hidden="true">K</span><span class="who-t">${nm}<span class="s">someone@example.com</span></span></div>
    <div class="grp">${textSize()}
      <div class="ctl"><span>Touch buttons</span><span class="vis" role="group" aria-label="Touch buttons side" style="margin-left:auto;width:168px">
        <button aria-pressed="false" data-hand="left">Left</button><button aria-pressed="true" data-hand="right">Right</button></span></div>
    </div></div><div class="col">
    <div class="rows">
      <button class="row" data-act="to-page" data-to="resources"><span class="ic" style="--k:var(--yellow)">${I('energy')}</span><span class="grow">Resources<span class="s">64% minerals · 38% gas</span></span><span class="chev">${ICONS.caretRight}</span></button>
      <button class="row" data-act="to-page" data-to="activity"><span class="ic" style="--k:var(--purple)">${I('activity')}</span><span class="grow">Activity<span class="s">3 working · 2 need you</span></span><span class="chev">${ICONS.caretRight}</span></button>
    </div>
    <div class="rows"><button class="row" data-act="noop"><span class="ic" style="--k:var(--red)">${I('signOut')}</span><span class="grow">Sign out</span></button></div>
  </div></div>`;
}
ACT['to-page'] = (b) => go(b.dataset.to);
ACT['name-ok'] = () => { S.editName = false; renderPage(); };
document.addEventListener('focusin', (e) => { if (e.target.dataset?.actFocus === 'name' && !S.editName) { S.editName = true; renderPage(); } });

/* ---------- in-game Accessibility uses the same text-size slider ---------- */
const basePage = page;
page = function (view, g) {
  if (view === 'a11y') {
    const sl = (k, t) => `<label class="ctl"><span>${t}</span><input type="range" min="0" max="100" value="${S.a11y[k]}" data-a11y="${k}" aria-label="${t}" style="--v:${S.a11y[k]}%"><span class="v">${S.a11y[k]}%</span></label>`;
    const sw = (k, t) => `<div class="ctl"><span>${t}</span><button class="switch" role="switch" aria-checked="${S.a11y[k]}" data-sw="${k}" aria-label="${t}"></button></div>`;
    return `${textSize()}<div class="grp">${sw('motion', 'Reduce motion')}${sw('flash', 'Reduce flashing')}</div><div class="grp">${sl('shake', 'Screen shake')}${sl('fx', 'Effect intensity')}</div>`;
  }
  return basePage(view, g);
};
document.addEventListener('click', (e) => { const b = e.target.closest('[data-hand]'); if (!b) return; for (const x of b.parentNode.children) x.setAttribute('aria-pressed', x === b); });
/* ---------- Activity overview: one card per game; zero workers is one line; an error is its own red card ---------- */
const JOBS = {
  blobs: [['Snivel on the roster', 'work', 'Working'], ['Versus board frames', 'you', 'Needs you'], ['Restore approved blob faces', 'work', 'Working']],
  goblin: [['Floating movement stick', 'work', 'Working'], ['Stairs backed against walls', 'you', 'Needs you']],
};
const ARTS = {
  blobs: [['blobs-play-p.png', 'Versus board · round 3'], ['blobs.jpg', 'Anime title card'], ['blobs-play-l.png', 'Landscape board']],
  goblin: [['goblin-play-p.png', 'Floor 2 stairs'], ['list-goblin-thumb.png', 'Cellar cover'], ['goblin-play-l.png', 'Stick test']],
};
function acard(id, jobs, arts) {
  const g = GAMES[id], w = jobs.filter((j) => j[1] === 'work').length, y = jobs.filter((j) => j[1] === 'you').length;
  return `<section class="acard" aria-label="${g.title}"><div class="hd"><img src="assets/${g.cover}" alt=""><span class="grow">${g.title}<span class="s">${w} working${y ? ` · ${y} need you` : ''}</span></span></div>
    <div class="grp">${jobs.map(([t, c, l]) => `<button class="job" data-act="to-page" data-to="chat"><span class="grow">${t}</span><span class="pill ${c}">${l}</span></button>`).join('')}</div>
    ${arts ? `<div class="arts">${arts.map(([src, cap]) => `<figure><img src="assets/${src}" alt="${cap}"><figcaption>${cap}</figcaption></figure>`).join('')}</div>` : ''}</section>`;
}
function pageActivity() {
  let body;
  if (S.state === 'idle') body = `<div class="idle"><span class="ic" style="--k:var(--aqua)">${I('check')}</span><span>Nothing running</span></div>`;
  else if (S.state === 'error') body = `<div class="err" role="alert"><span class="ic" style="--k:var(--red)">${I('bug')}</span><span class="grow">Goblin Cellar didn't load<span class="s">Activity service · 502</span></span><button class="orb sm glass" aria-label="Retry">${I('replay')}</button></div>${acard('blobs', JOBS.blobs, ARTS.blobs)}`;
  else body = acard('blobs', JOBS.blobs, ARTS.blobs) + acard('goblin', JOBS.goblin, ARTS.goblin);
  return `${head('Activity', 'settings')}<div class="pg-body">${body}</div>`;
}
/* ---------- Game Options at the start of a run (Blobs reads both only when a solo run starts) ---------- */
const STYLES = [['tetromino', 'Blocks'], ['colour-pair', 'Blobs'], ['alternating', 'Both']];
S.opt.style = 'tetromino';
const basePage2 = page;
page = function (view, g) {
  if (view === 'start') return `<div class="opts">
    <div class="optl"><span>Pieces</span><span class="vis" role="group" aria-label="Pieces">${STYLES.map(([v, l]) =>
      `<button aria-pressed="${S.opt.style === v}" data-style="${v}">${l}</button>`).join('')}</span></div>
    <div class="optl"><span>Starting level</span><span class="stepper"><button class="orb sm glass" data-lvl="-1" aria-label="Lower starting level">${I('caretLeft')}</button>
      <output aria-live="polite">${S.opt.level}</output><button class="orb sm glass" data-lvl="1" aria-label="Higher starting level">${I('caretRight')}</button></span></div>
    <button class="gbtn go" data-act="resume">${I('play')}Play</button></div>`;
  return basePage2(view, g);
};
document.addEventListener('click', (e) => {
  const st = e.target.closest('[data-style]'); if (st) { S.opt.style = st.dataset.style; renderMenu(); return; }
  const lv = e.target.closest('[data-lvl]'); if (lv) { S.opt.level = Math.min(10, Math.max(1, S.opt.level + +lv.dataset.lvl)); renderMenu(); }
});
/* ---------- Resources (GET /energy): what's left to build with; the Catalog is the asset library ---------- */
function pageResources() {
  const pref = S.pref || 'balanced';
  const meter = (t, icon, k, v, s) => `<div class="btile"><span class="top"><span class="ic" style="--k:${k}">${I(icon)}</span>${t}</span>
    <span class="n">${v}%</span><span class="meter" style="--k:${k}"><i style="--v:${v}%"></i></span><span class="s">${s}</span></div>`;
  const lim = (t, icon, k, left, of, when) => `<div class="ver"><span class="ic" style="--k:${k}">${I(icon)}</span><span class="grow">${t}<span class="s">resets ${when}</span></span><span class="amt">${left} / ${of}</span></div>`;
  return `${head('Resources', 'settings')}<div class="pg-body two"><div class="col">
    <div class="bal">${meter('Minerals', 'sparkle', 'var(--blue)', 64, 'resets Mon')}${meter('Gas', 'energy', 'var(--green)', 38, 'resets Dec 15')}</div>
    <div class="grp">${lim('New games', 'plus', 'var(--yellow)', 2, 3, 'Mon')}${lim('Edits', 'edit', 'var(--orange)', 17, 25, 'Mon')}</div>
    </div><div class="col">
    <div class="grp">${[['Voice', 'mic', 'var(--purple)', 22], ['Images', 'layers', 'var(--aqua)', 71]].map(([t, ic, k, v]) =>
      `<div class="ver"><span class="ic" style="--k:${k}">${I(ic)}</span><span class="grow">${t}<span class="meter" style="--k:${k};margin-top:6px"><i style="--v:${100 - v}%"></i></span></span><span class="amt">${100 - v}%</span></div>`).join('')}</div>
    <div class="optl"><span>Build quality</span><span class="vis" role="group" aria-label="Build quality">${[['save', 'Save'], ['balanced', 'Balanced'], ['best', 'Best']].map(([v, l]) =>
      `<button aria-pressed="${pref === v}" data-pref="${v}">${l}</button>`).join('')}</span></div>
  </div></div>`;
}
document.addEventListener('click', (e) => { const b = e.target.closest('[data-pref]'); if (b) { S.pref = b.dataset.pref; renderPage(); } });

/* ---------- game tools, refined ---------- */
GAMES.blobs.controls = [
  ['Move left', '←', 'A'], ['Move right', '→', 'D'], ['Soft drop', '↓', 'S'], ['Hard drop', 'Space', ''], ['Rotate', '↑', 'X'], ['Rotate back', 'Z', ''],
  ['Hold', 'C', 'Shift'], ['Use', 'E', ''], ['Confirm', 'Enter', ''], ['Back', 'Backspace', ''],
];
TOOLS.activity.sub = () => '2 working · 1 needs you';
TOOLS.versions.sub = (g) => 'v' + g.ver.split('.')[0] + ' live';
TOOLS.access.sub = () => Object.keys(S.access).length + ' people';
S.access = { Kevin: 'owner', 'Taylor Example Longer-Surname': 'edit', 'QA Reviewer': 'play', 'Guest from a private invite': 'hide', 'Sam (House of Loki)': 'play' };
const VIS = [['private', 'eyeOff', 'Private'], ['soon', 'eye', 'Coming soon'], ['live', 'play', 'Playable']];
S.vis = q.get('vis') || 'live';

const baseTool = tool;
tool = function (name, g, withHead) {
  const hd = withHead ? `<div class="tool-hd"><button class="orb sm glass" data-act="tool-back" aria-label="Back">${I('caretLeft')}</button><h3>${TOOLS[name].label}</h3></div>` : '';
  const major = +g.ver.split('.')[0];
  const va = (icon, t, sub, cls = '', act = 'noop') => `<button class="va ${cls}" data-act="${act}">${I(icon)}<span class="grow">${t}<span class="s">${sub}</span></span></button>`;
  const vrow = (id, dot, t, sub, acts) => `<div class="vrow" aria-expanded="${S.vopen === id}"><button class="vh" data-vopen="${id}" aria-expanded="${S.vopen === id}">
      ${dot.startsWith('i:') ? `<span class="ic" style="--k:${dot.split(':')[2]}">${I(dot.split(':')[1])}</span>` : `<span class="dot ${dot}" aria-hidden="true"></span>`}<span class="grow">${t}<span class="s">${sub}</span></span><span class="chev">${ICONS.caretRight}</span></button>
      <div class="vx"><div><div class="vacts">${acts}</div></div></div></div>`;
  if (name === 'versions') {
    const rel = [[major, 'Today', 'Snivel joins the roster', 'live'], [major - 1, 'Dec 5', 'Versus board frames'], [major - 2, 'Dec 3', 'Restores v' + (major - 4)], [major - 3, 'Nov 30', 'Anime title card'], [major - 4, 'Nov 28', 'Two-player join']];
    const list = [
      vrow('main', 'main', 'Main', 'build ' + major + '.3 · tested 20 min ago',
        va('play', 'Play main', 'Newest build, not live yet', '', 'to-play') + va('publish', 'Publish', 'Players get build ' + major + '.3 as v' + (major + 1), 'go') + va('plus', 'New version', 'A copy to try ideas apart from main')),
      ...rel.map(([v, d, t, st]) => vrow('v' + v, st || '', 'v' + v + (st ? '<span class="pill live">Live</span>' : ''), d + ' · ' + t,
        va('play', 'Play v' + v, 'Exactly what players had') + (st ? '' : va('rollback', 'Roll back to v' + v, 'Players get v' + v + ' again, as v' + (major + 1))))),
    ];
    const seg = `<span class="vis" role="group" aria-label="Who can see it">${VIS.map(([v, ic, l]) => `<button aria-pressed="${S.vis === v}" data-vis="${v}" aria-label="${l}">${I(ic)}${l === 'Coming soon' ? 'Soon' : l}</button>`).join('')}</span>`;
    return `<div class="tool">${hd}${seg}<div class="vl">${list.join('')}</div>
      <div class="vl">${vrow('other', 'i:versions:var(--purple)', 'Other versions', 'Version 2 · Faces test', va('edit', 'Edit Version 2', 'Builders stay on main') + va('play', 'Play Version 2', 'Its newest build'))}</div></div>`;
  }
  if (name === 'activity') {
    const items = S.game === 'goblin'
      ? [['Stairs backed against walls', 'you', 'Needs you'], ['Floating movement stick', 'work', 'Working'], ['Shield shatter on the boss', 'work', 'Working']]
      : [['Versus board frames', 'you', 'Needs you'], ['Snivel on the roster', 'work', 'Working'], ['Restore approved blob faces', 'work', 'Working']];
    return `<div class="tool">${hd}
      <button class="row" style="border-radius:18px" data-act="to-page" data-to="chat"><span class="ic" style="--k:var(--orange)">${I('reviews')}</span><span class="grow">Reviews</span><span class="badge" style="position:static">3</span></button>
      <div class="grp">${items.map(([t, c, l]) => `<button class="job" data-act="to-page" data-to="chat"><span class="grow">${t}</span><span class="pill ${c}">${l}</span></button>`).join('')}</div>
      <div class="vl">${vrow('order', 'i:layers:var(--blue)', 'Build order', '4 next', ['Two-player join', 'Phone Endless tap', 'Blobs trailer', 'Snivel versus row'].map((t, i) => `<div class="job"><span class="grow">${i + 1}. ${t}</span></div>`).join(''))}
      ${vrow('done', 'i:check:var(--green)', 'Completed', '12 done · 1 cancelled', [['Two-player join', 'Done'], ['Anime title card', 'Done'], ['Old forest menu', 'Cancelled']].map(([t, o]) => `<div class="job"><span class="grow">${t}</span><span class="pill ${o === 'Done' ? 'done' : 'off'}">${o}</span></div>`).join(''))}</div></div>`;
  }
  if (name === 'access') {
    const col = ['var(--orange)', 'var(--blue)', 'var(--aqua)', 'var(--purple)', 'var(--yellow)'];
    return `<div class="tool">${hd}<div class="rows">${Object.entries(S.access).map(([n, r], i) => `<div class="ver acc"><span class="who" style="--k:${col[i]}" aria-hidden="true">${n[0]}</span><span class="grow">${n}${r === 'owner' ? '<span class="s">Owner</span>' : ''}</span>
      ${r === 'owner' ? '' : `<span class="seg" role="group" aria-label="${n}">${[['hide', 'eyeOff', 'Hidden'], ['play', 'play', 'Can play'], ['edit', 'edit', 'Can edit']].map(([v, ic, l]) =>
        `<button aria-label="${l}" aria-pressed="${r === v}" data-role="${n}|${v}">${I(ic)}</button>`).join('')}</span>`}</div>`).join('')}</div></div>`;
  }
  if (name === 'settings') {
    return `<div class="tool">${hd}<label class="ctl"><span class="namef" style="flex:1"><input value="${g.title}" aria-label="Game name"></span></label></div>`;
  }
  return baseTool(name, g, withHead);
};
document.addEventListener('click', (e) => {
  const v = e.target.closest('[data-vopen]'); if (v) { S.vopen = S.vopen === v.dataset.vopen ? null : v.dataset.vopen; const r = v.parentNode; for (const x of r.parentNode.parentNode.querySelectorAll('.vrow')) { const on = x === r && S.vopen; x.setAttribute('aria-expanded', !!on); x.querySelector('.vh').setAttribute('aria-expanded', !!on); } return; }
  const s = e.target.closest('[data-vis]'); if (s) { S.vis = s.dataset.vis; for (const x of s.parentNode.children) x.setAttribute('aria-pressed', x === s); }
});
/* the run-start sheet sizes to its content and has no back: it opens before a run, not inside the pause menu */
const baseRenderMenu = renderMenu;
renderMenu = function () {
  baseRenderMenu();
  if (S.stack.at(-1) === 'start' && S.open) { const m = $('#menu'); m.style.height = ''; m.querySelector('[data-act=back]')?.remove(); const top = Math.max(10, Math.round((innerHeight - m.offsetHeight) / 2)); m.style.top = top + 'px'; }
};
/* review chrome: the #2041 pages */
const baseRenderReview = renderReview;
renderReview = function () {
  baseRenderReview(); if (!S.ui) return;
  const b = (v, l) => `<button data-rv="screen" data-v="${v}" aria-pressed="${S.screen === v}">${l}</button>`;
  $('#rv-sheet').insertAdjacentHTML('beforeend', `<div class="line"><span class="seg">${b('settings', 'Settings')}${b('resources', 'Resources')}${b('activity', 'Activity')}${b('chat', 'Chat')}</span>
    ${S.screen === 'activity' ? `<span class="seg">${['full', 'idle', 'error'].map((v) => `<button data-rv="state" data-v="${v}" aria-pressed="${S.state === v}">${v}</button>`).join('')}</span>` : ''}</div>`);
};

