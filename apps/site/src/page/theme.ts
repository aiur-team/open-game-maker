// The moon in the bar switches the page between light and dark; the visitor's choice is kept for the next visit.
const page = document.querySelector<HTMLElement>('.ow')!;
const button = page.querySelector<HTMLButtonElement>('.ow-nav button')!;
const press = () => button.setAttribute('aria-pressed', String(page.dataset.theme === 'dark'));
button.addEventListener('click', () => {
  page.dataset.theme = page.dataset.theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('ogm-site-theme', page.dataset.theme);
  press();
});
press();
