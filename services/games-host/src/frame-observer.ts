import { AUDIO_OUTPUT_FILE } from './audio-output.js';
import { ENTRY_AUDIO_FILE } from './entry-audio.js';

/** The filename and host query identify the v2 first-frame observer protocol. */
export const FRAME_OBSERVER_FILE = '__ogm_frame_observer_v2.js';
/** Platform code, not the game's: the games Worker serves this current copy to every published build (#4535). */
export const FRAME_OBSERVER = `(() => {
  window.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'touch') window.parent.postMessage({ type: 'ogm.frame.touch.v1' }, '*');
    else if (event.pointerType === 'mouse' || event.pointerType === 'pen') window.parent.postMessage({ type: 'ogm.frame.other.v1', mouse: true }, '*');
  }, { capture: true, passive: true });
  window.addEventListener('keydown', (event) => {
    if (event.isTrusted) held.add(event.code);
    // The page of a Mini game throws instead of an answer.
    try { if (event.target === document.body && handOff(event)) return; } catch {}
    if (!event.repeat) window.parent.postMessage({ type: 'ogm.frame.other.v1' }, '*');
  }, true);
  // Escape opens the host's pause menu unless the game uses it, which only shows once the game's own listeners ran.
  const later = window.setTimeout;
  const reportEscape = (event) => later(() => {
    if (!event.defaultPrevented) window.parent.postMessage({ type: 'ogm.frame.escape.v1', down: event.type === 'keydown' }, '*');
  });
  // One that a menu of the game took goes no further, nor do the repeats of one that was used in here or pressed on the
  // host's page: the SDK's canvas passes on to the host whatever it gets.
  let unused = false;
  const isField = (element) => element.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName);
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (event.repeat ? !unused : event.defaultPrevented) event.stopPropagation();
    if (event.repeat) return;
    unused = !event.defaultPrevented && !isField(event.target);
    if (unused) reportEscape(event);
  }, true);
  document.addEventListener('keyup', (event) => { if (event.key === 'Escape') reportEscape(event); }, true);
  // Browsers forget what had the focus in here when the host's menu takes it. Afterwards the keys go there again.
  let focused, letGo;
  // Keys that go to nobody are lost: the SDK and most engines listen on their canvas. So while nothing in here has the
  // focus, the open menu's item gets it, or the canvas, which shows no ring for it. A touchscreen stays as it is until a
  // key is pressed: then there is a keyboard (#5315).
  const touchscreen = window.matchMedia?.('(pointer: coarse)');
  const focusOn = (element) => {
    const canvas = element instanceof Canvas;
    // Safari ignores focusVisible, and a canvas it focuses during a key press would get a ring.
    if (canvas && !element.style.outline) element.style.outline = 'none';
    element.focus({ preventScroll: true, focusVisible: canvas ? false : undefined });
  };
  const wantsKeys = () =>
    [...document.querySelectorAll('[data-gm-focus]'), ...document.querySelectorAll('canvas[tabindex]')].find(isVisible);
  const giveGameKeys = (pressed = false) => {
    // The page of a Mini game throws instead of an answer.
    try { if ((touchscreen?.matches && !pressed) || !document.hasFocus() || document.activeElement !== document.body) return; } catch { return; }
    const target = wantsKeys();
    if (target) focusOn(target);
  };
  window.addEventListener('focusin', (event) => { focused = event.target; letGo = undefined; });
  window.addEventListener('focusout', () => later(() => {
    if (!document.hasFocus() || document.activeElement !== document.body) return;
    // A field that the game itself let go of stays that way, or a phone would bring its keyboard back.
    const last = focused;
    focused = undefined;
    if (!last || !isField(last) || !isVisible(last)) giveGameKeys();
    else letGo = last;
  }, 100));
  window.addEventListener('focus', () => {
    unused = false;
    if (document.activeElement === document.body && focused?.isConnected) focusOn(focused);
    giveGameKeys();
  });
  // Safari lets the page of another origin move the focus only during a press (#4535), so until then the keys reach the
  // body. The first one gives the game the focus and goes on to it, as if the game had had it all along.
  function handOff(event) {
    if (letGo?.isConnected && isVisible(letGo)) return false;
    giveGameKeys(true);
    const target = document.activeElement;
    if (target === document.body) return false;
    const copy = new event.constructor(event.type, event);
    // The constructor leaves out the old key numbers, which Emscripten's SDL still reads.
    for (const name of ['keyCode', 'which', 'charCode']) Object.defineProperty(copy, name, { value: event[name] });
    event.stopImmediatePropagation();
    if (!target.dispatchEvent(copy)) event.preventDefault();
    return true;
  }
  // On a touchscreen the host's page gets the first key, moves the focus in here and sends the key after it (#5315). The
  // browser may still keep the focus from the canvas, so the key goes to it by itself, and its release too.
  let passed;
  // While the game is busy, the release of a quick tap is heard before the key that the host sent.
  const held = new Set();
  let early;
  const pass = (type, key) => {
    const copy = new KeyboardEvent(type, { ...key, bubbles: true, cancelable: true, composed: true });
    // The constructor leaves out the old key numbers, which Emscripten's SDL still reads.
    for (const name of ['keyCode', 'which']) Object.defineProperty(copy, name, { value: key.keyCode });
    return passed.target.dispatchEvent(copy);
  };
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || event.data?.type !== 'ogm.frame.key.v1') return;
    event.stopImmediatePropagation();
    const { down, key } = event.data;
    try {
      if (!down) { release(key); return; }
      if (letGo?.isConnected && isVisible(letGo)) return;
      const active = document.activeElement;
      // A game with no such canvas listens on its page.
      const target = (active === document.body && wantsKeys()) || active;
      if (!target || isField(target)) return;
      if (target !== active) focusOn(target);
      passed = { target, code: key.code };
      // A browser clicks a button only for a key of its own.
      if (pass('keydown', key) && target.tagName === 'BUTTON' && /^(Enter|Space)$/.test(key.code)) target.click();
      if (early === key.code) release(key);
      early = undefined;
    } catch {}
  });
  const release = (key) => {
    if (passed?.code !== key.code) return;
    pass('keyup', key);
    passed = undefined;
  };
  window.addEventListener('blur', () => { held.clear(); early = undefined; });
  window.addEventListener('keyup', (event) => {
    if (!event.isTrusted) return;
    if (!held.delete(event.code)) early = event.code;
    if (passed?.code !== event.code) return;
    early = undefined;
    if (event.target === passed.target) { passed = undefined; return; }
    event.stopImmediatePropagation();
    release({ code: event.code, key: event.key, keyCode: event.keyCode });
  }, true);
  window.__ogmTouchObserverV1 = true;
  // These drawing hooks run after the Mini game realm guards browser globals.
  const Canvas = window.HTMLCanvasElement;
  const getStyle = window.getComputedStyle.bind(window);
  let sent = false;
  const originals = [];
  const pending = new Set();
  const observer = new MutationObserver(() => {
    for (const canvas of pending) if (isVisible(canvas)) { signal(true); break; }
  });
  observer.observe(document, { childList: true, subtree: true, attributes: true });
  function isVisible(element) {
    if (!element.isConnected) return false;
    const bounds = element.getBoundingClientRect();
    let visible = bounds.width > 0 && bounds.height > 0 && bounds.right > 0 && bounds.bottom > 0 && bounds.left < innerWidth && bounds.top < innerHeight;
    for (let node = element; visible && node; node = node.parentElement) {
      const style = getStyle(node);
      visible = style.visibility === 'visible' && Number(style.opacity) > 0;
    }
    return visible;
  }
  function signal(drawn = false) {
    if (sent) return;
    sent = true;
    observer.disconnect();
    pending.clear();
    for (const [prototype, name, original, wrapped] of originals) {
      try { if (prototype[name] === wrapped) prototype[name] = original; } catch {}
    }
    if (drawn) {
      window.__ogmObservedFrame = true;
      window.dispatchEvent(new Event('ogm-observed-frame'));
    }
    window.parent.postMessage({ type: 'ogm.frame.ready.v2' }, '*');
    // A click into the game while it loaded found no canvas yet.
    giveGameKeys();
  }
  window.addEventListener('gm-frame-ready', () => signal(), { once: true });
  const paths = new WeakSet();
  const points = new WeakMap();
  if (window.Path2D) {
    const NativePath = window.Path2D;
    const wrapped = new Proxy(NativePath, { construct(target, args, newTarget) {
      const path = Reflect.construct(target, args, newTarget);
      if ((typeof args[0] === 'string' && args[0].trim()) || paths.has(args[0])) paths.add(path);
      return path;
    }});
    try { window.Path2D = wrapped; if (window.Path2D === wrapped) originals.push([window, 'Path2D', NativePath, wrapped]); } catch {}
  }
  // Track path construction so an empty fill or stroke is not mistaken for a rendered frame.
  for (const constructor of [window.CanvasRenderingContext2D, window.Path2D]) {
    if (!constructor) continue;
    for (const name of ['beginPath', 'moveTo', 'lineTo', 'rect', 'roundRect', 'arc', 'arcTo', 'ellipse', 'quadraticCurveTo', 'bezierCurveTo', 'addPath']) {
      const prototype = constructor.prototype;
      if (!Object.prototype.hasOwnProperty.call(prototype, name)) continue;
      const original = prototype[name];
      if (typeof original !== 'function') continue;
      const wrapped = function (...args) {
        const result = original.apply(this, args);
        if (name === 'beginPath') { paths.delete(this); points.delete(this); }
        else if (name === 'addPath') { if (paths.has(args[0])) paths.add(this); }
        else if (name === 'moveTo' || name === 'lineTo') {
          const previous = points.get(this);
          if (name === 'lineTo' && previous && (previous[0] !== args[0] || previous[1] !== args[1])) paths.add(this);
          points.set(this, [args[0], args[1]]);
        } else {
          const previous = points.get(this);
          const paints = ((name !== 'rect' && name !== 'roundRect') || (args[2] && args[3])) &&
            (name !== 'arc' || (args[2] > 0 && args[3] !== args[4])) &&
            (name !== 'ellipse' || (args[2] > 0 && args[3] > 0 && args[5] !== args[6])) &&
            (name !== 'arcTo' || !!previous);
          if (paints) paths.add(this);
          points.set(this, [NaN, NaN]);
        }
        return result;
      };
      try { prototype[name] = wrapped; if (prototype[name] === wrapped) originals.push([prototype, name, original, wrapped]); } catch {}
    }
  }
  // Older SDKs have no ready event. Observe the first drawing operation on a visible, connected game canvas.
  for (const [constructor, names] of [
    [window.CanvasRenderingContext2D, ['drawImage', 'fillRect', 'strokeRect', 'fillText', 'strokeText', 'putImageData', 'fill', 'stroke']],
    [window.WebGLRenderingContext, ['drawArrays', 'drawElements']],
    [window.WebGL2RenderingContext, ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']],
  ]) {
    if (!constructor) continue;
    for (const name of names) {
      const prototype = constructor.prototype;
      if (!Object.prototype.hasOwnProperty.call(prototype, name)) continue;
      const original = prototype[name];
      if (typeof original !== 'function') continue;
      const wrapped = function (...args) {
        const result = original.apply(this, args);
        if (sent) return result;
        try {
        // Calls with no vertices, instances, text, or destination area cannot paint a frame.
        const nonpositive = (value) => typeof value === 'number' && value <= 0;
        if ((name === 'fill' || name === 'stroke') && !paths.has(window.Path2D && args[0] instanceof window.Path2D ? args[0] : this)) return result;
        if ((name === 'drawArrays' || name === 'drawArraysInstanced') && (nonpositive(args[2]) || (name === 'drawArraysInstanced' && nonpositive(args[3])))) return result;
        if ((name === 'drawElements' || name === 'drawElementsInstanced') && (nonpositive(args[1]) || (name === 'drawElementsInstanced' && nonpositive(args[4])))) return result;
        if ((name === 'fillRect' || name === 'strokeRect') && (!args[2] || !args[3])) return result;
        if ((name === 'fillText' || name === 'strokeText') && ((typeof args[0] === 'string' && !args[0]) || (args.length > 3 && nonpositive(args[3])))) return result;
        if (name === 'drawImage') {
          const source = args[0];
          const width = source?.videoWidth ?? source?.naturalWidth ?? source?.width;
          const height = source?.videoHeight ?? source?.naturalHeight ?? source?.height;
          if ((typeof width === 'number' && width <= 0) || (typeof height === 'number' && height <= 0) || (args.length === 5 && (!args[3] || !args[4])) || (args.length === 9 && (!args[3] || !args[4] || !args[7] || !args[8]))) return result;
        }
        if (name !== 'putImageData' && typeof this.globalAlpha === 'number' && this.globalAlpha <= 0) return result;
        if (name === 'putImageData' && (!args[0]?.width || !args[0]?.height || (args.length >= 7 && (!args[5] || !args[6])))) return result;
          const canvas = this.canvas;
          if (canvas instanceof Canvas) {
            // A WebGL shadow/offscreen pass is not a frame on the game canvas.
            if (typeof this.getParameter === 'function' && this.getParameter(this.DRAW_FRAMEBUFFER_BINDING ?? this.FRAMEBUFFER_BINDING) !== null) return result;
            if (isVisible(canvas)) signal(true);
            else pending.add(canvas);
          }
        } catch {}
        return result;
      };
      try { prototype[name] = wrapped; if (prototype[name] === wrapped) originals.push([prototype, name, original, wrapped]); } catch {}
    }
  }
})();`;

/** Install before the game's scripts so existing SDK builds can report their first rendered frame and hand their audio
 * output to the host (audio-output.ts). */
export function observeFrameHtml(html: string, audioOutput = false, entryAudio = false): string {
  const script =
    `<script src="./${FRAME_OBSERVER_FILE}"></script>` +
    (entryAudio ? `<script src="./${ENTRY_AUDIO_FILE}"></script>` : '') +
    (audioOutput ? `<script src="./${AUDIO_OUTPUT_FILE}"></script>` : '');
  const doctype = /^\s*<!doctype[^>]*>/iu.exec(html);
  return doctype ? `${html.slice(0, doctype[0].length)}${script}${html.slice(doctype[0].length)}` : script + html;
}
