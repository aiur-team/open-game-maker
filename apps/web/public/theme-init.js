// Run before stylesheets and the app bundle so the saved theme is present on first paint.
try {
  const saved = localStorage.getItem('ogm.theme');
  document.documentElement.dataset.ogmTheme = saved === 'light' || saved === 'prism' ? saved : 'dark';
} catch {
  document.documentElement.dataset.ogmTheme = 'dark';
}
// The title poster is artwork for the home page, not a loading screen for other routes.
if (location.pathname !== '/' || location.hash === '#new' || location.hash === '#library') {
  document.documentElement.dataset.ogmInitialSurface = 'app';
}
// The games list first asks who is signed in, then for the account and the games. No script is needed to ask, so the
// questions go out while the scripts load. src/lib/api/head-start.ts hands the answers to the app.
// An API at another address (vite.config.ts) is not asked ahead.
if (/^\/all\/?$/.test(location.pathname) && !('ogmApiElsewhere' in document.documentElement.dataset)) {
  const session = fetch('/auth/get-session', { credentials: 'include' });
  const signedIn = session.then((response) => response.clone().json());
  const ask = (path) =>
    signedIn.then((someone) => (someone ? fetch(path, { credentials: 'include' }) : Promise.reject(new Error('out'))));
  window.ogmHeadStart = {
    '/auth/get-session': session,
    '/api/v1/me': ask('/api/v1/me'),
    '/api/v1/games': ask('/api/v1/games'),
  };
  // The app asks again itself when one of them fails.
  for (const answer of Object.values(window.ogmHeadStart)) answer.catch(() => {});
}
