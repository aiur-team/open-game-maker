/* Usage view (core #2158) and the per-request workflow sketch (core #2159) on the #2041 settings base.
   ?screen=usage &role=creator|admin &open=minerals|gas &usd=1 (admin dollars) &deps=1 (aiur dependency overlay)
   ?screen=chat&wf=1 (per-request workflow sheet). Readings are aiur's GET /api/v1/capacity and /api/v1/usage as observed
   2026-12-08 10:44Z on the NUC (instance e110d74831); Gas from OGM's own fal ledger, ElevenLabs and OpenRouter readings. */
PAGES.push('usage');
Object.assign(S, {
  role: q.get('role') === 'admin' ? 'admin' : 'creator', uopen: q.get('open') || null, usd: q.get('usd') === '1',
  deps: q.get('deps') === '1', wf: q.get('wf') === '1',
  gates: { mock: true, proto: true }, model: 'codex', effort: 'medium', reqwf: 'final',
});

const TZ = 'America/Los_Angeles';
const when = (iso, long) => iso ? new Intl.DateTimeFormat('en-US', long
  ? { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }
  : { timeZone: TZ, weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(iso)) : null;

/* real readings; left = % remaining, null = unknown */
const USAGE = {
  minerals: {
    icon: 'assets/minerals.svg', k: 'var(--blue)',
    rows: [
      { name: 'Claude', acct: 'second', ic: 'agent', left: 90, resets: '2026-12-11T09:00:00Z' },
      { name: 'Claude', acct: 'default', ic: 'agent', left: 13, resets: '2026-12-11T01:00:00Z' },
      { name: 'Codex', acct: 'gamebuilder', ic: 'agent', left: 3, resets: '2026-12-10T07:37:24Z', held: true, stale: true },
    ],
  },
  gas: {
    icon: 'assets/gas.svg', k: 'var(--green)',
    rows: [
      { name: 'Images', acct: 'fal', ic: 'layers', left: 100, usd: [0, 9] },
      { name: 'Voice', acct: 'ElevenLabs', ic: 'mic', left: null },
      { name: 'OpenRouter', acct: 'key', ic: 'link', left: 28, usd: [72.27, 100] },
    ],
  },
};
/* headline: Minerals pools the accounts work can move between; Gas is the tightest known paid balance */
const headline = (r) => { const v = USAGE[r].rows.map((x) => x.left).filter((x) => x !== null); return v.length ? (r === 'minerals' ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : Math.min(...v)) : null; };
const nextReset = (r) => USAGE[r].rows.map((x) => x.resets).filter(Boolean).sort()[0] || null;
const usdTotal = (r) => USAGE[r].rows.filter((x) => x.usd).reduce((a, x) => [a[0] + x.usd[0], a[1] + x.usd[1]], [0, 0]);
const money = (n) => '$' + (n % 1 ? n.toFixed(2) : n);
const DEP = { usage: 'aiur usage + capacity', workflows: 'aiur Workflows', prefs: 'aiur model + effort' };
const dep = (k) => `data-dep="${k}" data-dep-l="${DEP[k]}"`;

const STAGES = [['mock', 'sparkle', 'Mock'], ['proto', 'play', 'Prototype'], ['build', 'versions', 'Build'], ['check', 'check', 'Check']];
const WF = {
  final: { gates: { mock: false, proto: false }, label: 'Final' },
  stages: { gates: { mock: true, proto: true }, label: 'Mock → prototype → final' },
  design: { gates: { mock: true, proto: true }, label: 'Full design', options: true },
};
/* who does what, per stage: you review where a gate is on (Build always ends in your review); the agent does every stage */
function lanes(gates, opt = {}) {
  const you = (k) => k === 'check' ? '<span class="cell none"></span>'
    : (k === 'build' || gates[k])
      ? `<span class="cell you${opt.options && k === 'mock' ? ' many" data-n="A–E' : ''}" ${opt.edit && k !== 'build' ? `role="button" tabindex="0" data-gate="${k}" aria-pressed="true" aria-label="Review ${k}"` : ''}>${I('eye')}</span>`
      : `<span class="cell skip" ${opt.edit ? `role="button" tabindex="0" data-gate="${k}" aria-pressed="false" aria-label="Review ${k}"` : ''}></span>`;
  return `<div class="lanes${opt.small ? ' sm' : ''}" role="group" aria-label="Review stages">
    <span class="who" style="--k:var(--purple)" aria-label="You">K</span>${STAGES.map(([k]) => you(k)).join('')}
    <span class="who ag" aria-label="Agent">${I('agent')}</span><span class="track" aria-hidden="true"></span>${STAGES.map(([k, ic], i) => `<span class="cell ag" style="grid-column:${i + 2}">${I(ic)}</span>`).join('')}
    <span></span>${STAGES.map(([, , l]) => `<span class="lab">${l}</span>`).join('')}</div>`;
}
const EFFORT = { claude: ['low', 'medium', 'high', 'max'], codex: ['low', 'medium', 'high', 'xhigh'] };
const MODELS = [['claude', 'Claude', ''], ['codex', 'Codex', 'gpt-6.1-terra']];

function meterTile(r, title) {
  const v = headline(r), u = USAGE[r], open = S.uopen === r, admin = S.role === 'admin' && S.usd, t = usdTotal(r), nr = nextReset(r);
  return `<button class="btile utile" data-uopen="${r}" aria-expanded="${open}" ${dep('usage')}>
    <span class="top"><img class="rimg" src="${u.icon}" alt="">${title}<span class="chev" aria-hidden="true">${ICONS.caretRight}</span></span>
    <span class="n">${v === null ? '–' : v + '%'}</span><span class="meter" style="--k:${u.k}"><i style="--v:${v ?? 0}%"></i></span>
    <span class="s">${admin && t[1] ? money(t[0]) + ' / ' + money(t[1]) : (nr ? when(nr) : '&nbsp;')}</span></button>`;
}
function drill(r) {
  const admin = S.role === 'admin' && S.usd;
  return `<div class="grp drill" ${dep('usage')}>${USAGE[r].rows.map((x) => {
    const sub = [x.acct, x.resets ? when(x.resets, true) : null].filter(Boolean).join(' · ');
    const pills = (x.held ? '<span class="pill rev">Paused</span>' : '') + (x.stale ? '<span class="pill off">10 min old</span>' : '');
    const amt = admin && x.usd ? money(x.usd[0]) + ' / ' + money(x.usd[1]) : (x.left === null ? '?' : x.left + '%');
    return `<div class="ver"><span class="ic" style="--k:${USAGE[r].k}">${I(x.ic)}</span><span class="grow">${x.name}${pills}<span class="s">${sub}</span>
      <span class="meter${x.left === null ? ' unk' : ''}" style="--k:${USAGE[r].k};margin-top:6px"><i style="--v:${x.left ?? 0}%"></i></span></span><span class="amt">${amt}</span></div>`;
  }).join('')}</div>`;
}
function defaults() {
  const ef = EFFORT[S.model];
  /* Kevin 12-08: the review workflow is chosen per request in chat (#2159), not a global setting */
  return `<div class="optl" ${dep('prefs')}><span>Effort</span>
      <span class="vis" role="group" aria-label="Model">${MODELS.map(([v, l, m]) => `<button aria-pressed="${S.model === v}" data-model="${v}">${l}${m ? `<small>${m}</small>` : ''}</button>`).join('')}</span>
      <span class="vis eff" role="group" aria-label="Effort">${ef.map((e, i) => `<button aria-pressed="${S.effort === e}" data-effort="${e}">${e}<span class="pips" aria-hidden="true">${'<i></i>'.repeat(i + 1)}</span></button>`).join('')}</span></div>`;
}
function pageUsage() {
  const admin = S.role === 'admin';
  const end = admin ? `<button class="orb glass end" data-act="usd" aria-label="Show dollars" aria-pressed="${S.usd}"><span class="i usd" aria-hidden="true">$</span></button>` : '';
  return `${head('Usage', 'settings', end)}<div class="pg-body two"><div class="col">
    <div class="bal">${meterTile('minerals', 'Minerals')}${meterTile('gas', 'Gas')}</div>
    ${S.uopen ? drill(S.uopen) : ''}
    </div><div class="col">${defaults()}</div></div>`;
}
const baseRenderPage = renderPage;
renderPage = function () {
  if (S.screen !== 'usage') { baseRenderPage(); if (S.screen === 'chat' && S.wf) addWorkflowSheet(); return; }
  $('#scr-page').innerHTML = `<div class="glows" aria-hidden="true"><i></i><i></i><i></i><i></i></div>${pageUsage()}`;
  $('#scr-page').classList.toggle('deps', S.deps);
};

/* ---------- per-request workflow (sketch): chosen at send time, defaults to the account's Review setting ---------- */
function addWorkflowSheet() {
  const el = $('#scr-page'); el.classList.toggle('deps', S.deps);
  el.querySelector('.chat').innerHTML = '<div class="bubble">Snivel is on the roster. What next?</div>';
  el.querySelector('.chatbar .field').textContent = 'A rival character for Snivel';
  el.querySelector('.chatbar .field').classList.add('typed');
  const cur = WF[S.reqwf];
  el.querySelector('.chatbar').insertAdjacentHTML('beforebegin', `<div class="wfsheet glass" ${dep('workflows')}>
    ${Object.entries(WF).map(([k, w]) => `<button class="wfopt" data-wf="${k}" aria-pressed="${S.reqwf === k}"><span class="wft">${w.label}${k === 'stages' ? '<span class="pill test">Default</span>' : ''}</span>${lanes(w.gates, { small: true, options: w.options })}</button>`).join('')}
  </div>`);
  /* while text is typed, the voice orbs give way to the workflow chip (Send stays) */
  el.querySelectorAll('.chatbar [aria-label="Hold to talk"],.chatbar [aria-label="Talk live"]').forEach((x) => x.remove());
  el.querySelector('.chatbar [aria-label="Attach files"]').insertAdjacentHTML('afterend', `<button class="orb sm glass wfchip" aria-label="Workflow: ${cur.label}" aria-expanded="true">${I('eye')}<span class="n">${1 + Object.values(cur.gates).filter(Boolean).length}</span></button>`);
}

/* ---------- entry points: Settings row, edit-mode menu ---------- */
const chipHTML = () => `<span class="uchip"><img src="assets/minerals.svg" alt="">${headline('minerals')}%<img src="assets/gas.svg" alt="">${headline('gas')}%</span>`;
const basePageSettings = pageSettings;
pageSettings = function () {
  return basePageSettings().replace(/<button class="row" data-act="to-page" data-to="resources">[\s\S]*?<\/button>/,
    `<button class="row" data-act="to-page" data-to="usage" aria-label="Usage: Minerals ${headline('minerals')} percent, Gas ${headline('gas')} percent"><span class="grow">Usage${chipHTML()}</span><span class="chev">${ICONS.caretRight}</span></button>`);
};
const baseEditRoot = editRoot;
editRoot = function (g) {
  return baseEditRoot(g).replace('<div class="quiet">', `<button class="row glass urow" data-act="to-page" data-to="usage" aria-label="Usage: Minerals ${headline('minerals')} percent, Gas ${headline('gas')} percent">${chipHTML()}<span class="chev">${ICONS.caretRight}</span></button><div class="quiet">`);
};

ACT.usd = () => { S.usd = !S.usd; renderPage(); };
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-uopen],[data-gate],[data-model],[data-effort],[data-wf]'); if (!t) return;
  if (t.dataset.uopen) S.uopen = S.uopen === t.dataset.uopen ? null : t.dataset.uopen;
  if (t.dataset.gate) S.gates[t.dataset.gate] = !S.gates[t.dataset.gate];
  if (t.dataset.model) { const i = EFFORT[S.model].indexOf(S.effort); S.model = t.dataset.model; S.effort = EFFORT[S.model][Math.max(0, i)]; }
  if (t.dataset.effort) S.effort = t.dataset.effort;
  if (t.dataset.wf) S.reqwf = t.dataset.wf;
  renderPage();
});

/* review chrome */
const baseRenderReview2 = renderReview;
renderReview = function () {
  baseRenderReview2(); if (!S.ui) return;
  const sg = (k, opts) => `<span class="seg">${opts.map(([v, l]) => `<button data-rv="${k}" data-v="${v}" aria-pressed="${String(S[k]) === String(v)}">${l}</button>`).join('')}</span>`;
  $('#rv-sheet').insertAdjacentHTML('beforeend', `<div class="line">${sg('screen', [['usage', 'Usage']])}${sg('wf', [['false', 'Chat'], ['true', 'Chat + workflow']])}
    ${sg('role', [['creator', 'Creator'], ['admin', 'Admin']])}${sg('deps', [['false', 'Design'], ['true', 'aiur deps']])}</div>`);
};
