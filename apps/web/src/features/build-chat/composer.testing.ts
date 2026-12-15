import { fireEvent, within } from '@testing-library/react';

export function composerControls(container: ParentNode = document) {
  const root = container.querySelector('aiur-composer')?.shadowRoot;
  if (!root) throw new Error('Expected a mounted Aiur composer');
  const controls = within(root as unknown as HTMLElement);
  return {
    input: controls.getByRole<HTMLTextAreaElement>('textbox'),
    send: controls.getByRole<HTMLButtonElement>('button', { name: 'Send' }),
  };
}

export function enterComposerText(text: string, container?: ParentNode) {
  const controls = composerControls(container);
  fireEvent.input(controls.input, { target: { value: text } });
  return controls.send;
}
