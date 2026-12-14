import {
  defaultTreeAdapter,
  html as htmlNamespace,
  parseFragment,
  serialize,
  type DefaultTreeAdapterTypes as Html,
} from 'parse5';
import { generate, ident, parse as parseCss, walk as walkCss, type CssNode } from 'css-tree';

type InlineStyle = { text: string; dispose(): void };
type Target = { id: string; image?: string; style?: { source: string; properties: string[] }; sheet?: string };

function hasResource(node: CssNode): boolean {
  let found = false;
  walkCss(node, (child) => {
    if (
      child.type === 'Url' ||
      (child.type === 'Atrule' && ident.decode(child.name).toLowerCase() === 'import') ||
      (child.type === 'Function' &&
        ['url', 'src', 'image', 'image-set', '-webkit-image-set', 'cross-fade', '-webkit-cross-fade'].includes(
          ident.decode(child.name).toLowerCase(),
        ))
    )
      found = true;
  });
  return found;
}

function separateStyle(source: string): { safe: string; properties: string[] } {
  const ast = parseCss(source, { context: 'declarationList', parseCustomProperty: true });
  if (ast.type !== 'DeclarationList') return { safe: source, properties: [] };
  const safe: string[] = [];
  const properties: string[] = [];
  ast.children.forEach((node) => {
    if (node.type === 'Declaration' && hasResource(node)) properties.push(ident.decode(node.property));
    else safe.push(generate(node));
  });
  return { safe: safe.join(';'), properties };
}

function sheetHasResource(source: string): boolean {
  return hasResource(parseCss(source, { parseCustomProperty: true }));
}

/** Keep parser-created image and style URLs inert until they have passed through the asset broker. */
export function installAssetHtml(rewriteStyle: (source: string, declarations: boolean) => Promise<InlineStyle>): {
  dispose(): void;
} {
  const proto = Element.prototype;
  const original = Object.getOwnPropertyDescriptor(proto, 'innerHTML');
  if (!original?.set || !original.get) throw new Error('HTML setter unavailable');
  const nodeProto = Node.prototype;
  const cloneDescriptor = Object.getOwnPropertyDescriptor(nodeProto, 'cloneNode');
  const nativeClone = nodeProto.cloneNode;
  const documentProto = Document.prototype;
  const importDescriptor = Object.getOwnPropertyDescriptor(documentProto, 'importNode');
  const nativeImport = documentProto.importNode;
  const marker = `data-ogm-html-${Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
  const disposers = new Set<() => void>();
  const finalizer =
    typeof FinalizationRegistry === 'undefined'
      ? undefined
      : new FinalizationRegistry<() => void>((release) => release());
  const retain = (element: Element, dispose: () => void) => {
    const release = () => {
      if (!disposers.delete(release)) return;
      finalizer?.unregister(release);
      dispose();
    };
    disposers.add(release);
    finalizer?.register(element, release, release);
  };
  const snapshot = (style: CSSStyleDeclaration): Map<string, [string, string]> => {
    const result = new Map<string, [string, string]>();
    for (let index = 0; index < style.length; index += 1) {
      const name = style.item(index);
      result.set(name, [style.getPropertyValue(name), style.getPropertyPriority(name)]);
    }
    return result;
  };
  let closed = false;
  let nextId = 0;
  type Binding = {
    target: Target;
    expectedStyle: Map<string, [string, string]>;
    expectedSheet: string | null;
    preserved: Set<string>;
  };
  const bindings = new WeakMap<Element, Binding>();
  const changedProperties = (before: Map<string, [string, string]>, after: Map<string, [string, string]>) => {
    const changed = new Set<string>();
    for (const name of new Set([...before.keys(), ...after.keys()])) {
      const first = before.get(name);
      const second = after.get(name);
      if (first?.[0] !== second?.[0] || first?.[1] !== second?.[1]) changed.add(name);
    }
    return changed;
  };
  const bindStyles = (element: Element, target: Target, preserved = new Set<string>()) => {
    if (!target.style && target.sheet === undefined) return;
    const styled = element instanceof HTMLElement ? element : undefined;
    if (styled && target.style) {
      const safe = snapshot(styled.style);
      let inserted = false;
      for (const property of target.style.properties) {
        if (!styled.style.getPropertyValue(property)) {
          styled.style.setProperty(property, 'unset');
          inserted = true;
        }
      }
      // Preserve the resource-free declarations that a shorthand placeholder may reset.
      if (inserted)
        for (const [property, [value, priority]] of safe) styled.style.setProperty(property, value, priority);
    }
    const baseline = styled ? snapshot(styled.style) : new Map<string, [string, string]>();
    const binding: Binding = {
      target,
      expectedStyle: baseline,
      expectedSheet: element.textContent,
      preserved: new Set(preserved),
    };
    bindings.set(element, binding);
    for (const [source, declarations] of [
      [target.style?.source, true],
      [target.sheet, false],
    ] as const) {
      if (source === undefined) continue;
      void rewriteStyle(source, declarations)
        .then((css) => {
          if (closed || (!declarations && element.textContent !== binding.expectedSheet)) return css.dispose();
          if (declarations && styled && target.style) {
            const rewritten = parseCss(css.text, { context: 'declarationList', parseCustomProperty: true });
            if (rewritten.type !== 'DeclarationList') return css.dispose();
            const current = snapshot(styled.style);
            const changed = changedProperties(baseline, current);
            for (const property of binding.preserved) changed.add(property);
            rewritten.children.forEach((node) => {
              if (node.type !== 'Declaration') return;
              const property = ident.decode(node.property);
              styled.style.setProperty(property, generate(node.value), node.important ? 'important' : '');
            });
            for (const property of changed) {
              const value = current.get(property);
              if (value) styled.style.setProperty(property, value[0], value[1]);
              else styled.style.removeProperty(property);
            }
            binding.expectedStyle = snapshot(styled.style);
            binding.preserved = changed;
          } else {
            element.textContent = css.text;
            binding.expectedSheet = css.text;
          }
          retain(element, css.dispose);
        })
        .catch(() => undefined);
    }
  };
  const rebindClone = (originalNode: Node, clonedNode: Node, deep?: boolean) => {
    const rebind = (source: Node, copy: Node) => {
      if (source instanceof Element && copy instanceof Element) {
        const binding = bindings.get(source);
        if (binding) {
          const preserved = new Set(binding.preserved);
          if (source instanceof HTMLElement)
            for (const property of changedProperties(binding.expectedStyle, snapshot(source.style)))
              preserved.add(property);
          if (source instanceof HTMLElement && copy instanceof HTMLElement) {
            for (const property of preserved) {
              const value = source.style.getPropertyValue(property);
              if (value) copy.style.setProperty(property, value, source.style.getPropertyPriority(property));
              else copy.style.removeProperty(property);
            }
          }
          const target = { ...binding.target };
          if (source.textContent !== binding.expectedSheet || (!deep && source instanceof HTMLStyleElement))
            delete target.sheet;
          bindStyles(copy, target, preserved);
        }
      }
      if (!deep) return;
      for (let index = 0; index < source.childNodes.length; index += 1) {
        const child = copy.childNodes[index];
        if (child) rebind(source.childNodes[index]!, child);
      }
      if (source instanceof HTMLTemplateElement && copy instanceof HTMLTemplateElement)
        rebind(source.content, copy.content);
    };
    rebind(originalNode, clonedNode);
  };
  const patchedClone = function (this: Node, deep?: boolean): Node {
    const clone = nativeClone.call(this, deep);
    rebindClone(this, clone, deep);
    return clone;
  };
  const patchedImport = function (this: Document, source: Node, deep?: boolean): Node {
    const clone = nativeImport.call(this, source, deep);
    rebindClone(source, clone, deep);
    return clone;
  };
  const setter = function (this: Element, value: string | null) {
    const html = value === null ? '' : String(value);
    if (html.length > 4 * 1024 * 1024) throw new Error('HTML fragment too large');
    const context = defaultTreeAdapter.createElement(
      this.localName,
      (this.namespaceURI ?? htmlNamespace.NS.HTML) as htmlNamespace.NS,
      [],
    );
    const fragment = parseFragment(context, html, {});
    const targets: Target[] = [];
    let elements = 0;
    const walk = (parent: Html.ParentNode) => {
      for (const node of parent.childNodes) {
        if (!('tagName' in node)) continue;
        if (++elements > 20_000) throw new Error('HTML fragment has too many elements');
        const target: Target = { id: String(nextId++) };
        if (node.namespaceURI === 'http://www.w3.org/1999/xhtml') {
          const image = node.tagName === 'img' ? node.attrs.find((attr) => attr.name === 'src') : undefined;
          if (image) {
            target.image = image.value;
            node.attrs = node.attrs.filter((attr) => attr !== image);
          }
          const style = node.attrs.find((attr) => attr.name === 'style');
          if (style) {
            const split = separateStyle(style.value);
            if (split.properties.length) {
              target.style = { source: style.value, properties: split.properties };
              style.value = split.safe;
            }
          }
          if (node.tagName === 'style') {
            const text = node.childNodes.map((child) => ('value' in child ? child.value : '')).join('');
            if (sheetHasResource(text)) {
              target.sheet = text;
              node.childNodes = [];
            }
          }
        }
        if (target.image !== undefined || target.style !== undefined || target.sheet !== undefined) {
          node.attrs = node.attrs.filter((attr) => attr.name !== marker);
          node.attrs.push({ name: marker, value: target.id });
          targets.push(target);
        }
        walk(node);
        if ('content' in node) walk(node.content);
      }
    };
    walk(fragment);
    original.set!.call(this, targets.length ? serialize(fragment) : html);
    if (!targets.length) return;
    const elementsById = new Map<string, Element>();
    const roots: ParentNode[] = [this instanceof HTMLTemplateElement ? this.content : this];
    for (const root of roots) {
      for (const element of root.querySelectorAll(`[${marker}], template`)) {
        if (element instanceof HTMLTemplateElement) roots.push(element.content);
        const id = element.getAttribute(marker);
        element.removeAttribute(marker);
        if (id !== null) elementsById.set(id, element);
      }
    }
    for (const target of targets) {
      const element = elementsById.get(target.id);
      if (!element) continue;
      if (target.image !== undefined && element instanceof HTMLImageElement) element.src = target.image;
      bindStyles(element, target);
    }
  };
  Object.defineProperty(proto, 'innerHTML', { ...original, set: setter });
  Object.defineProperty(nodeProto, 'cloneNode', { configurable: true, writable: true, value: patchedClone });
  Object.defineProperty(documentProto, 'importNode', { configurable: true, writable: true, value: patchedImport });
  return {
    dispose() {
      if (closed) return;
      closed = true;
      for (const dispose of disposers) dispose();
      disposers.clear();
      if (Object.getOwnPropertyDescriptor(proto, 'innerHTML')?.set === setter)
        Object.defineProperty(proto, 'innerHTML', original);
      if (nodeProto.cloneNode === patchedClone) {
        if (cloneDescriptor) Object.defineProperty(nodeProto, 'cloneNode', cloneDescriptor);
        else delete (nodeProto as Partial<Node>).cloneNode;
      }
      if (documentProto.importNode === patchedImport) {
        if (importDescriptor) Object.defineProperty(documentProto, 'importNode', importDescriptor);
        else delete (documentProto as Partial<Document>).importNode;
      }
    },
  };
}
