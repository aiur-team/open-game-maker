/* Per-request workflow in chat (core #2159, Kevin 2026-12-08). The agent sizes each request: a quick fix is just built
   (sparkle), a larger one runs mock → prototype → build (flow). An icon sits between the thread and the composer; tapping
   it opens the diagram and a Quick fix / Full workflow toggle. Switching posts a line in the chat and the agent replies,
   so it can change its tickets and plan. ?screen=chat&wf=1 &req=small|large &wfx=1 (open) &sw=1 (after a switch) */
ICONS.flow = '<svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><g transform="scale(10.667)" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="14" width="4" height="6" rx="2" fill="currentColor" fill-opacity=".2"/><rect x="10" y="9.5" width="4" height="10.5" rx="2" fill="currentColor" fill-opacity=".2"/><rect x="16.5" y="4" width="4" height="16" rx="2" fill="currentColor" fill-opacity=".2"/></g></svg>';
const REQ = {
  small: { me: 'Make the jump a little higher.', agent: 'Raising jump height by 10%. Building it now.', mode: 'quick' },
  large: { me: 'A rival character for Snivel.', agent: "I'll mock three rivals for you to pick from, then prototype the winner before building.", mode: 'full' },
};
Object.assign(S, { req: q.get('req') === 'large' ? 'large' : 'small', wfx: q.get('wfx') === '1', sw: q.get('sw') === '1' });
S.wfm = REQ[S.req].mode; if (S.sw) S.wfm = S.wfm === 'quick' ? 'full' : 'quick';
const WFMODE = {
  quick: { icon: 'sparkle', label: 'Quick fix', gates: { mock: false, proto: false }, stages: ['build', 'check'] },
  full: { icon: 'flow', label: 'Full workflow', gates: { mock: true, proto: true }, stages: ['mock', 'proto', 'build', 'check'] },
};
const SWITCHED = {
  quick: 'Switching to a quick fix: no mock or prototype round. Building it directly; you review the result.',
  full: "Switching to the full workflow: I'll mock it first and send you a card, then a playable prototype before the build.",
};
function wfDiagram(m) {
  /* Kevin 12-08: agent works a step, then you test it: each eye sits after its step, staggered on the top lane */
  const st = WFMODE[m].stages, steps = STAGES.filter(([k]) => st.includes(k));
  const reviewed = (k) => k === 'build' || WFMODE[m].gates[k];
  let col = 2, cells = '';
  steps.forEach(([k, ic, l], i) => {
    cells += `<span class="cell ag" style="grid-row:2;grid-column:${col}">${I(ic)}</span><span class="lab" style="grid-row:3;grid-column:${col}">${l}</span>`;
    if (reviewed(k)) cells += `<span class="cell you" style="grid-row:1;grid-column:${col + 1}">${I('eye')}</span>`;
    col += 2;
  });
  return `<div class="wfd2" role="img" aria-label="${WFMODE[m].label}" style="--n:${col - 2}">
    <span class="who" style="grid-row:1;grid-column:1" aria-label="You">${I('person')}</span>
    <span class="who ag" style="grid-row:2;grid-column:1" aria-label="Agent">${I('agent')}</span>
    <span class="track" aria-hidden="true"></span>${cells}</div>`;
}
addWorkflowSheet = function () {
  const el = $('#scr-page'), r = REQ[S.req], m = WFMODE[S.wfm];
  el.querySelector('.chat').innerHTML = `<div class="bubble me">${r.me}</div><div class="bubble">${r.agent}</div>`
    + (S.sw ? `<div class="sysl">${I(m.icon)}<span>${m.label}</span></div><div class="bubble">${SWITCHED[S.wfm]}</div>` : '');
  const panel = S.wfx ? `<div class="wfpanel glass">
      <span class="seg wfseg" role="group" aria-label="Workflow">${Object.entries(WFMODE).map(([k, w]) => `<button data-wfm="${k}" aria-pressed="${S.wfm === k}">${I(w.icon)}<span>${w.label}</span></button>`).join('')}</span>
      ${wfDiagram(S.wfm)}</div>` : '';
  el.querySelector('.chatbar').insertAdjacentHTML('beforebegin', `<div class="wfrow">${panel}
    <button class="orb sm glass wfind ${S.wfm}" data-act="wfx" aria-label="${m.label}" aria-expanded="${S.wfx}">${I(m.icon)}</button></div>`);
};
ACT.wfx = () => { S.wfx = !S.wfx; renderPage(); };
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-wfm]'); if (!t || t.dataset.wfm === S.wfm) return;
  S.wfm = t.dataset.wfm; S.sw = S.wfm !== REQ[S.req].mode; renderPage();
});
const baseRenderReview3 = renderReview;
renderReview = function () {
  baseRenderReview3(); if (!S.ui) return;
  const sg = (k, opts) => `<span class="seg">${opts.map(([v, l]) => `<button data-rv="${k}" data-v="${v}" aria-pressed="${String(S[k]) === String(v)}">${l}</button>`).join('')}</span>`;
  $('#rv-sheet').insertAdjacentHTML('beforeend', `<div class="line">${sg('req', [['small', 'Small ask'], ['large', 'Large ask']])}</div>`);
};
