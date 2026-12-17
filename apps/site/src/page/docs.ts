const KEY = 'ogm-docs-audience';

function saved(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/* Netlify also serves the docs entry at /docs without a trailing slash. */
if (/^\/docs\/?$/.test(location.pathname) && !location.hash && saved() === 'agent') {
  location.replace('/docs/agent/');
}

for (const button of document.querySelectorAll<HTMLButtonElement>('.toggle button')) {
  button.addEventListener('click', () => {
    try {
      localStorage.setItem(KEY, button.dataset.audience ?? 'human');
    } catch {
      /* private browsing: the choice lasts for this visit only */
    }
    if (button.getAttribute('aria-pressed') !== 'true') location.href = button.dataset.href ?? '/docs/';
  });
}

document.querySelector<HTMLSelectElement>('#mobile-nav')?.addEventListener('change', (event) => {
  location.href = (event.target as HTMLSelectElement).value;
});
