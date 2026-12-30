import { parse, serialize, type CookieOptions } from 'hono/utils/cookie';

type Found = { session: { expiresAt: Date } };

/**
 * Better Auth sends a browser its cookie only when it renews the session, so a cookie can end before its session does
 * (#4833). The app asks `/auth/get-session` at every start, and this makes the cookie last as long as the session again.
 */
export function withSessionCookie(
  request: Request,
  response: Response,
  found: Found,
  { name, attributes }: { name: string; attributes: CookieOptions },
): Response {
  const value = parse(request.headers.get('cookie') ?? '', name)[name];
  const answered = response.headers.getSetCookie().some((cookie) => cookie.startsWith(`${name}=`));
  if (!value || answered || !response.ok || request.headers.has('authorization')) return response;
  const maxAge = Math.floor((found.session.expiresAt.getTime() - Date.now()) / 1000);
  const headers = new Headers(response.headers);
  if (maxAge > 0) headers.append('set-cookie', serialize(name, value, { ...attributes, maxAge }));
  return new Response(response.body, { status: response.status, headers });
}
