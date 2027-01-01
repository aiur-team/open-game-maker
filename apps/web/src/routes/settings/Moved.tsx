import { Navigate, useLocation, useParams } from 'react-router';

/** An address Settings had before its tabs: it opens the new one and keeps the query, the hash and the state. */
export function Moved({ to, query = {} }: { to: string; query?: Record<string, string> }) {
  const { search, hash, state } = useLocation();
  const params = useParams();
  const target = new URLSearchParams(search);
  for (const [name, value] of Object.entries(query)) target.set(name, value);
  const pathname = to.replace(/:(\w+)/gu, (_, name: string) => encodeURIComponent(params[name] ?? ''));
  return <Navigate replace to={{ pathname, search: target.toString(), hash }} state={state} />;
}
