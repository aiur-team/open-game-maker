import { fireEvent, screen } from '@testing-library/react';

/** Types into the Report a bug sheet's text field and returns its Send button. */
export function enterReportText(text: string) {
  fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), { target: { value: text } });
  return screen.getByRole('button', { name: 'Send' });
}
