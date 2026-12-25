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

form.noValidate = true;
email.addEventListener('input', () => say(''));
form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (button.disabled) return;
  email.value = email.value.trim();
  if (!email.validity.valid) {
    say('Enter a valid email.', true);
    return email.focus();
  }
  say('');
  button.disabled = true;
  void send();
});

async function send(): Promise<void> {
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
    button.disabled = false;
  }
}
