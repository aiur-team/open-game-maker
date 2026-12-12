import { parseHttpUrl } from './library-check.js';

const errors = ['offline', 'tls', 'auth', 'notfound', 'server', 'timeout', 'checksum', 'space', 'io'] as const;
export type NetErrorCode = (typeof errors)[number];

export interface NetOptions {
  auth?: boolean;
  apiBase?: string;
  resume?: boolean;
  maxtime?: number;
}

export interface NetResult {
  status: 'done' | 'error';
  http: number;
  curl: number;
  code?: NetErrorCode;
  bytes: number;
}

export interface NetClient {
  get(url: string, out: string, opts?: NetOptions): Promise<NetResult>;
  post(url: string, bodyPath: string, out: string, opts?: NetOptions): Promise<NetResult>;
  unpak(inPath: string, outDir: string): Promise<NetResult>;
  progress(out: string, total: number): number;
}

interface NetFs {
  readText(path: string): string | null;
  writeAtomic(path: string, text: string): void;
  remove(path: string): void;
  stat(path: string): { size: number; mtimeMs?: number } | null;
}

const ioError: NetResult = { status: 'error', http: 0, curl: 0, code: 'io', bytes: 0 };

function result(text: string): NetResult {
  const fields = new Map<string, string>();
  for (const line of text.trimEnd().split('\n')) {
    const equals = line.indexOf('=');
    if (equals < 1 || fields.has(line.slice(0, equals))) return ioError;
    fields.set(line.slice(0, equals), line.slice(equals + 1));
  }

  const status = fields.get('status');
  const numbers = ['http', 'curl', 'bytes'].map((key) => {
    const value = fields.get(key);
    return value && /^\d+$/.test(value) ? Number(value) : NaN;
  });
  if ((status !== 'done' && status !== 'error') || !numbers.every(Number.isSafeInteger)) return ioError;

  const [http, curl, bytes] = numbers;
  const code = errors.find((error) => error === fields.get('code'));
  return status === 'done' ? { status, http, curl, bytes } : { status, http, curl, bytes, code: code ?? 'io' };
}

export function createNetClient(fs: NetFs, runRoot: string): NetClient & { poll(): void } {
  const dir = `${runRoot}/net`;
  const waiting = new Map<string, (response: NetResult) => void>();
  let sequence = 0;
  let heartbeat: number | undefined;
  let lastAlive = 0;

  function request(fields: Record<string, string | number>): Promise<NetResult> {
    const entries = Object.entries(fields);
    if (entries.some(([, value]) => /[\r\n\0]/.test(String(value)))) return Promise.resolve(ioError);
    const id = String(++sequence).padStart(12, '0');
    const body = entries.map(([key, value]) => `${key}=${value}\n`).join('');
    try {
      fs.writeAtomic(`${dir}/${id}.req`, body);
      if (waiting.size === 0) lastAlive = performance.now();
      return new Promise((resolve) => waiting.set(id, resolve));
    } catch {
      return Promise.resolve(ioError);
    }
  }

  function transfer(op: 'get' | 'post', url: string, out: string, options: NetOptions, body = '') {
    // The shell separately checks the normalized origin against its auth file.
    const destination = parseHttpUrl(url, true);
    if (!destination) return Promise.resolve(ioError);
    const api = parseHttpUrl(options.apiBase, true);
    const authOrigin = options.auth && api?.origin === destination.origin ? destination.origin : '';
    const maxtime = options.maxtime ?? 20;
    if (!Number.isSafeInteger(maxtime) || maxtime < 0) return Promise.resolve(ioError);
    return request({
      op,
      url: destination.href,
      out,
      auth: Number(Boolean(authOrigin)),
      apiBase: authOrigin,
      resume: Number(op === 'get' && Boolean(options.resume)),
      body,
      maxtime,
    });
  }

  return {
    get: (url, out, opts = {}) => transfer('get', url, out, opts),
    post: (url, bodyPath, out, opts = {}) => transfer('post', url, out, opts, bodyPath),
    unpak: (inPath, outDir) => request({ op: 'unpak', in: inPath, out: outDir }),
    progress: (out, total) => Math.min(total, fs.stat(`${out}.part`)?.size ?? 0),
    poll() {
      if (!waiting.size) return;
      const now = performance.now();
      try {
        const signal = fs.stat(`${dir}/heartbeat`)?.mtimeMs;
        if (signal !== undefined && signal !== heartbeat) {
          heartbeat = signal;
          lastAlive = now;
        }
      } catch {
        // A failed heartbeat read uses the same timeout as a stopped daemon.
      }
      for (const [id, resolve] of waiting) {
        const path = `${dir}/${id}.res`;
        try {
          const text = fs.readText(path);
          if (text !== null) {
            fs.remove(path);
            resolve(result(text));
          } else {
            if (now - lastAlive < 10_000) continue;
            fs.remove(`${dir}/${id}.req`);
            resolve(ioError);
          }
        } catch {
          resolve(ioError);
        }
        waiting.delete(id);
      }
    },
  };
}
