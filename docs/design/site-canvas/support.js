/* Local test runtime for .dc.html artboards (an approximation of the canvas runtime, for screenshots only):
   holes, sc-for, sc-if, dc-import, JSX-style events, setState re-render. */
(function () {
  class DCLogic {
    constructor(props) { this.props = props || {}; this.state = undefined; }
    setState(p) { this.state = Object.assign({}, this.state || {}, typeof p === 'function' ? p(this.state || {}) : p); scheduleRender(); }
  }
  window.DCLogic = DCLogic;
  const HOLE = /\{\{\s*([^}]+?)\s*\}\}/g;
  function lookup(scope, path) {
    path = path.trim();
    if (path === 'true') return true; if (path === 'false') return false; if (path === 'null') return null;
    if (/^-?\d+(\.\d+)?$/.test(path)) return Number(path);
    if (/^'.*'$|^".*"$/.test(path)) return path.slice(1, -1);
    let v = scope;
    for (const k of path.split('.')) { if (v == null) return undefined; v = v[k]; }
    return v;
  }
  function interp(str, scope) {
    const whole = /^\{\{\s*([^}]+?)\s*\}\}$/.exec(str);
    if (whole) return lookup(scope, whole[1]);
    return str.replace(HOLE, (_, k) => { const v = lookup(scope, k); return v == null ? '' : String(v); });
  }
  const files = {};
  function load(name) {
    if (files[name]) return files[name];
    const x = new XMLHttpRequest(); x.open('GET', name + '.dc.html', false); x.send();
    const doc = new DOMParser().parseFromString(x.responseText, 'text/html');
    const s = doc.querySelector('script[data-dc-script]');
    const C = new Function('DCLogic', s.textContent + '\nreturn Component;')(DCLogic);
    files[name] = { tpl: doc.querySelector('x-dc'), C };
    return files[name];
  }
  const instances = {};
  function renderChildren(src, scope, parent, ns, key) {
    let i = 0;
    for (const c of Array.from(src.childNodes)) renderNode(c, scope, parent, ns, key + '.' + (i++));
  }
  function renderNode(n, scope, parent, ns, key) {
    if (n.nodeType === 3) { parent.appendChild(document.createTextNode(interp(n.nodeValue, scope) ?? '')); return; }
    if (n.nodeType !== 1) return;
    const tag = n.tagName.toLowerCase();
    if (tag === 'helmet') return;
    if (tag === 'sc-if') { if (interp(n.getAttribute('value'), scope)) renderChildren(n, scope, parent, ns, key); return; }
    if (tag === 'sc-for') {
      const list = interp(n.getAttribute('list'), scope) || []; const as = n.getAttribute('as');
      list.forEach((item, idx) => renderChildren(n, Object.assign({}, scope, { [as]: item, $index: idx }), parent, ns, key + '[' + idx + ']'));
      return;
    }
    if (tag === 'dc-import') {
      const name = n.getAttribute('name'); const f = load(name); const props = {};
      for (const a of Array.from(n.attributes)) {
        if (a.name === 'name' || a.name.startsWith('hint-')) continue;
        props[a.name.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = interp(a.value, scope);
      }
      const ik = key + ':' + name;
      let inst = instances[ik];
      if (!inst) { inst = instances[ik] = new f.C(props); }
      inst.props = props;
      const vals = inst.renderVals() || {};
      renderChildren(f.tpl, vals, parent, ns, ik);
      return;
    }
    const isSvg = ns || tag === 'svg';
    const el = isSvg ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
    for (const a of Array.from(n.attributes)) {
      const m = /^on([a-z]+)$/i.exec(a.name);
      if (m) {
        const fn = interp(a.value, scope);
        if (typeof fn === 'function') el.addEventListener(m[1].toLowerCase(), (e) => { e.stopPropagation(); fn(e); });
        continue;
      }
      const v = interp(a.value, scope);
      if (v === false || v == null) continue;
      el.setAttribute(a.name, v === true ? '' : String(v));
    }
    renderChildren(n, scope, el, isSvg && tag !== 'foreignobject', key);
    parent.appendChild(el);
  }
  let root, mainInst, tpl, pending = false, mount;
  function scheduleRender() { if (!pending) { pending = true; Promise.resolve().then(() => { pending = false; render(); }); } }
  function render() {
    const scrolls = Array.from(mount.querySelectorAll('.ab-body')).map((e) => e.scrollTop);
    const frag = document.createDocumentFragment();
    renderChildren(tpl, mainInst.renderVals() || {}, frag, false, 'root');
    mount.replaceChildren(frag);
    Array.from(mount.querySelectorAll('.ab-body')).forEach((e, i) => { e.scrollTop = scrolls[i] || 0; });
  }
  function run() {
    tpl = document.querySelector('x-dc');
    const helmet = tpl.querySelector('helmet');
    if (helmet) Array.from(helmet.childNodes).forEach((c) => document.head.appendChild(c.cloneNode(true)));
    const s = document.querySelector('script[data-dc-script]');
    const C = new Function('DCLogic', s.textContent + '\nreturn Component;')(DCLogic);
    mainInst = new C({});
    tpl.remove();
    mount = document.createElement('div'); document.body.appendChild(mount);
    render();
    window.__dcReady = true;
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
})();
