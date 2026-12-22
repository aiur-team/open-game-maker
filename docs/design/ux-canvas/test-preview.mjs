import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const project = resolve(import.meta.dirname, 'project');
const runtime = readFileSync(resolve(project, 'support.js'), 'utf8');

export function preview(file, props = {}, connectedDoc) {
  const parser = new DOMParser();
  const location = new URL(file, 'https://preview.test/project/');
  const parsed = parser.parseFromString(
    readFileSync(resolve(project, '..', '.' + location.pathname), 'utf8'),
    'text/html',
  );
  const doc = connectedDoc ?? parsed;
  if (connectedDoc) {
    doc.head.replaceChildren(...parsed.head.childNodes);
    doc.body.replaceChildren(...parsed.body.childNodes);
  }
  const script = doc.querySelector('[data-dc-script]');
  const spec = JSON.parse(script.getAttribute('data-props'));
  for (const [name, value] of Object.entries(props)) {
    spec[name].default = value;
  }
  script.setAttribute('data-props', JSON.stringify(spec));
  class LocalRequest {
    open(_method, path) {
      this.path = new URL(path, location).pathname;
    }
    send() {
      this.responseText = readFileSync(resolve(project, '..', '.' + this.path), 'utf8');
      this.onload?.();
    }
  }
  const start = new Function('window', 'document', 'location', 'XMLHttpRequest', 'DOMParser', runtime);
  // Component scripts are compiled with new Function and read the outer browser location.
  window.history.replaceState(null, '', location.pathname + location.search + location.hash);
  start({}, doc, location, LocalRequest, DOMParser);
  if (doc.readyState === 'loading') doc.dispatchEvent(new Event('DOMContentLoaded'));
  return doc.querySelector('x-dc');
}
