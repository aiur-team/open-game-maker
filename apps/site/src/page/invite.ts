// "Request an Invite": sends the form to Netlify Forms without leaving the page. Without this script the browser sends it.
const form = document.querySelector<HTMLFormElement>('#invite form')!;
const email = form.querySelector<HTMLInputElement>('[type=email]')!;
const button = form.querySelector('button')!;
const error = form.querySelector('.i-error')!;
const done = document.querySelector<HTMLElement>('#invite .i-done')!;

const say = (text: string, invalid = false) => {
  error.textContent = text;
  email.setAttribute('aria-invalid', String(invalid));
};

let sending = false;

form.noValidate = true;
email.addEventListener('input', () => say(''));
form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (sending) return;
  email.value = email.value.trim();
  if (!email.validity.valid) {
    say('Enter a valid email.', true);
    return email.focus();
  }
  say('');
  void send();
});

/** The button stays enabled: disabling it would take the focus away from somebody who pressed it by keyboard. */
const busy = (on: boolean) => {
  sending = on;
  button.setAttribute('aria-disabled', String(on));
};

async function send(): Promise<void> {
  busy(true);
  const body = new URLSearchParams();
  for (const [name, value] of new FormData(form)) body.append(name, String(value));
  try {
    const answer = await fetch('/', { method: 'POST', body, signal: AbortSignal.timeout(10_000) });
    if (!answer.ok) throw new Error(String(answer.status));
    form.hidden = true;
    done.textContent = 'Request sent.';
    done.focus();
  } catch {
    say('Not sent. Try again.');
  } finally {
    busy(false);
  }
}
