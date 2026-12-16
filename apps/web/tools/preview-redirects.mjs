// The preview serves its API and web shell on one origin, independently of Netlify's static routes.
export function previewRedirects(api) {
  return [
    `/api/*  ${api}/api/:splat  200`,
    `/blobs/sha256/*  ${api}/blobs/sha256/:splat  200`,
    `/auth/*  ${api}/auth/:splat  200`,
    '/proto  /proto/  301',
    '/proto/*  /proto/:splat  200',
    '/assets/*  /404  404',
    `/new  ${api}/api/v1/web-shell/new  200!`,
    `/g/*  ${api}/api/v1/web-shell/g/:splat  200!`,
    `/game/*  ${api}/api/v1/web-shell/game/:splat  200!`,
    `/:slug/review/*  ${api}/api/v1/web-shell/:slug/review/:splat  200!`,
    `/:slug/edit  ${api}/api/v1/web-shell/:slug/edit  200!`,
    `/:slug/*  ${api}/api/v1/web-shell/:slug/:splat  200`,
    '/*  /index.html  200',
  ].join('\n');
}
