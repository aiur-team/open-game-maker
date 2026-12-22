import { chatWriteGuard } from './qa-chat-e2e.js';

export type SavedChange = {
  /** `undefined` until the server answered. */
  status?: number;
  rev?: number;
  baseBuildId: string;
  label?: string;
  commands: { op: string; control?: string; targets?: 'global' | string[]; value?: unknown }[];
  patches: unknown[];
  inverse: unknown[];
  inverseCommands?: unknown[];
};

/** What must never leave this check: it costs energy or money, publishes the game or changes its defaults. */
const COSTS =
  /\/(jobs|releases?|publish|unpublish|promote|orders|previews|tickets|conversation|checkout|billing)(\/|$)/u;

/**
 * Which of the editor's writes may reach the server. The check saves and undoes design changes, scenes and ratings on
 * the test game. Everything else is stopped here, so a wrong press can neither start a paid job nor publish.
 */
export function editorWriteGuard(origin: string, gameId: string, prompt = '') {
  /* The chat's own guard lets one exact message through, and only after `chat.arm()`. */
  const chat = chatWriteGuard(origin, { surface: 'editor', gameId }, prompt, '');
  const game = `/api/v1/games/${gameId}`;
  const own: [RegExp, RegExp][] = [
    [/^POST$/u, /^\/branches\/main\/transactions$/u],
    [/^POST$/u, /^\/branches\/main\/instance-count/u],
    [/^PUT$/u, /^\/saves\/auto$/u],
    [/^(POST|PUT)$/u, /^\/editor\/scenes(\/[^/]+(\/(revisions|check|restore))?)?$/u],
    [/^PATCH$/u, /^\/editor\/scenes\/[^/]+$/u],
    [/^(POST|DELETE)$/u, /^\/assets\/allowlist(\/dislikes)?$/u],
    [/^PATCH$/u, /^\/assets\/decisions$/u],
  ];
  return {
    chat,
    /** Refused writes that cost something or publish: the editor asked for them without being told to. */
    costly: new Set<string>(),
    /** Other refused writes. A part of the editor may need one of them, so the report names them. */
    unknown: new Set<string>(),
    allow(method: string, url: URL, body: unknown): boolean {
      if (/^(GET|HEAD|OPTIONS)$/u.test(method)) return true;
      if (method === 'POST' && url.pathname.startsWith(`/frame-bootstrap/${gameId}/`)) return true;
      const path = url.pathname.startsWith(`${game}/`) ? url.pathname.slice(game.length) : undefined;
      if (url.origin === origin && path && own.some(([verb, rest]) => verb.test(method) && rest.test(path)))
        return true;
      if (url.origin === origin && method === 'POST' && /^\/api\/(v1\/)?catalog\//u.test(url.pathname)) return true;
      if (chat.allow(method, url, body, '')) return true;
      /* Opening the chat asks for a voice key. Nobody talks here, and a call costs money. */
      if (url.origin === origin && url.pathname === '/api/v1/voice/token') return false;
      const asked = `${method} ${url.origin === origin ? '' : url.origin}${url.pathname}`;
      (COSTS.test(url.pathname) ? this.costly : this.unknown).add(asked);
      return false;
    },
  };
}
