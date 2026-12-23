// Element tags and classes only; repeated siblings (one chip per tag, one cell per stat) collapse to one,
// so two games differ here only if the layout itself differs.
export function shape(element: Element): string {
  const children = [...element.children].map(shape).filter((child, index, all) => child !== all[index - 1]);
  const name = `${element.tagName.toLowerCase()}${[...element.classList].map((name) => `.${name}`).join('')}`;
  return element.tagName === 'DL' || element.tagName === 'svg' ? name : `${name}(${children.join(',')})`;
}
