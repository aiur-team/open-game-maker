/** Find the focused control inside any open shadow roots. */
export function activeControl(document: Document): Element | null {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}

/** The dialogs on screen, the top one last. The page also holds closed ones. */
export function openModals(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[aria-modal="true"], dialog[open]')].filter(
    (element) => !element.closest('[hidden], [inert], [aria-hidden="true"]') && element.getClientRects().length > 0,
  );
}

/** Query focusable descendants, including controls inside open shadow roots. */
export function queryControls(root: ParentNode, selector: string): HTMLElement[] {
  const found: HTMLElement[] = [];
  for (const node of root.querySelectorAll('*')) {
    if (node instanceof HTMLElement && node.matches(selector)) found.push(node);
    if (node.shadowRoot) found.push(...queryControls(node.shadowRoot, selector));
  }
  return found;
}

export function composedContains(parent: Node, child: Node): boolean {
  let current: Node = child;
  while (true) {
    if (parent.contains(current)) return true;
    const root = current.getRootNode();
    if (!(root instanceof ShadowRoot)) return false;
    current = root.host;
  }
}

export function composedClosest(element: Element, selector: string): Element | null {
  let current: Element | null = element;
  while (current) {
    const found = current.closest(selector);
    if (found) return found;
    const root = current.getRootNode();
    current = root instanceof ShadowRoot ? root.host : null;
  }
  return null;
}
