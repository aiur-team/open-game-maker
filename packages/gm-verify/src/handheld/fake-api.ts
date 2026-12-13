import { createHash, randomBytes } from 'node:crypto';
import { open } from 'node:fs/promises';
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type RequestListener,
  type ServerResponse,
} from 'node:http';
import { createServer as createHttpsServer, type ServerOptions as HttpsServerOptions } from 'node:https';
import type { AddressInfo, Socket } from 'node:net';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

import { deviceLibraryPath, handheldLibrarySchema, type HandheldLibrary } from '@ogm/contracts';

import { parseFakeApiArgs } from './fake-api-cli.js';
import {
  API_PREFIX,
  buildLibrary,
  DEVICE_PREFIX,
  sameArchive,
  type FakeLibraryInput,
  type FixtureFile,
} from './fake-library.js';

export type { FakeLibraryInput } from './fake-library.js';

const faultRoutes = ['library', 'download', 'claim', 'sync', 'state', 'health', '*'] as const;
const faultKinds = ['500', '404', '401', 'slow', 'drop', 'truncate', 'badsha'] as const;
const maxBodyBytes = 2 * 1024 * 1024;
const maxTimerMs = 2_147_483_647;

export interface Fault {
  route: (typeof faultRoutes)[number];
  kind: (typeof faultKinds)[number];
  times?: number;
  ms?: number;
  afterBytes?: number;
}

export interface LogEntry {
  method: string;
  path: string;
  range: string | null;
  auth: boolean;
  status: number | null;
  bytes: number;
  fault: Fault['kind'] | null;
  at: string;
}

export interface FakeApiOptions {
  library: FakeLibraryInput;
  host?: string;
  port?: number;
  tls?: Pick<HttpsServerOptions, 'key' | 'cert'>;
  deviceTokens?: string[];
  claimTokens?: string[];
  expiredClaimTokens?: string[];
  faults?: Fault[];
}

export interface FakeApi {
  url: string;
  apiBase: string;
  setLibrary(input: FakeLibraryInput): Promise<void>;
  setFaults(faults: Fault[]): void;
  log(): LogEntry[];
  synced(): Map<string, unknown>;
  close(): Promise<void>;
}

class RequestError extends Error {
  constructor(
    readonly status: number,
    error: string,
  ) {
    super(error);
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && values.some((candidate) => candidate === value);
}

function isOptionalNonnegativeInteger(value: unknown, max = Number.MAX_SAFE_INTEGER): boolean {
  return value === undefined || (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max);
}

function parseFaults(value: unknown): Fault[] {
  if (
    !Array.isArray(value) ||
    !value.every(
      (fault: unknown): fault is Fault =>
        isObject(fault) &&
        isOneOf(faultRoutes, fault.route) &&
        isOneOf(faultKinds, fault.kind) &&
        isOptionalNonnegativeInteger(fault.times) &&
        isOptionalNonnegativeInteger(fault.ms, maxTimerMs) &&
        isOptionalNonnegativeInteger(fault.afterBytes),
    )
  ) {
    throw new RequestError(400, 'invalid_faults');
  }
  return value.filter((fault) => fault.times !== 0).map((fault) => ({ ...fault }));
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  if (Number(req.headers['content-length']) > maxBodyBytes) throw new RequestError(413, 'body_too_large');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBodyBytes) throw new RequestError(413, 'body_too_large');
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks, size).toString('utf8');
  try {
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() === 'application/x-ndjson') {
      const [header, ...records]: unknown[] = body
        .split('\n')
        .filter((line) => line.trim())
        .map((line) => JSON.parse(line));
      return { header, records };
    }
    return JSON.parse(body) as unknown;
  } catch {
    throw new RequestError(400, 'invalid_json');
  }
}

function json(res: ServerResponse, entry: LogEntry, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  const length = Buffer.byteLength(payload);
  entry.status = status;
  if (entry.method !== 'HEAD') entry.bytes = length;
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': length }).end(payload);
}

function matchesIfNoneMatch(req: IncomingMessage, etag: string): boolean {
  const opaqueTag = etag.replace(/^W\//, '');
  return (
    req.headers['if-none-match']?.split(',').some((value) => {
      const candidate = value.trim();
      return candidate === '*' || candidate.replace(/^W\//, '') === opaqueTag;
    }) ?? false
  );
}

type ByteRange = { start: number; end: number };

/** A malformed or multi-range request falls back to the full file. */
function downloadRange(header: string | undefined, size: number): ByteRange | 'unsatisfiable' | undefined {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!match || (!match[1] && !match[2])) return undefined;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (start >= size || start > end) return 'unsatisfiable';
  return { start, end };
}

async function download(
  req: IncomingMessage,
  res: ServerResponse,
  entry: LogEntry,
  file: FixtureFile,
  takeBodyFault: (includesLastByte: boolean) => Fault | undefined,
): Promise<void> {
  await using handle = await open(file.path, 'r').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') throw new RequestError(404, 'not_in_library');
    throw error;
  });
  if (!sameArchive(file.stats, await handle.stat({ bigint: true }))) {
    throw new RequestError(404, 'not_in_library');
  }
  const { sizeBytes, sha256 } = file;
  const etag = `"${sha256}"`;
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', 'private, max-age=0');
  if (matchesIfNoneMatch(req, etag)) {
    entry.status = 304;
    res.writeHead(304).end();
    return;
  }
  const head = req.method === 'HEAD';
  const ifRange = req.headers['if-range'];
  const rangeHeader = !head && (!ifRange || ifRange === etag) ? req.headers.range : undefined;
  const range = downloadRange(rangeHeader, sizeBytes);
  if (range === 'unsatisfiable') {
    res.setHeader('Content-Range', `bytes */${sizeBytes}`);
    json(res, entry, 416, { error: 'range_not_satisfiable' });
    return;
  }
  const { start, end } = range ?? { start: 0, end: sizeBytes - 1 };
  const length = end - start + 1;
  if (range) res.setHeader('Content-Range', `bytes ${start}-${end}/${sizeBytes}`);
  entry.status = range ? 206 : 200;
  res.writeHead(entry.status, { 'Content-Type': 'application/octet-stream', 'Content-Length': length });
  if (head) {
    res.end();
    return;
  }

  const fault = takeBodyFault(end === sizeBytes - 1);
  if (fault) entry.fault = fault.kind;
  const truncate = fault?.kind === 'truncate';
  const bytesToSend = truncate ? Math.min(fault.afterBytes ?? Math.floor(length / 2), length - 1) : length;
  if (bytesToSend > 0) {
    const trackBytes = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        entry.bytes += chunk.length;
        if (fault?.kind === 'badsha' && start + entry.bytes === sizeBytes) {
          chunk[chunk.length - 1] ^= 0xff;
        }
        callback(null, chunk);
      },
    });
    await pipeline(handle.createReadStream({ start, end: start + bytesToSend - 1 }), trackBytes, res, {
      end: !truncate,
    });
  } else {
    res.flushHeaders();
  }
  // Queue the reset behind the partial response so curl can keep the bytes it received.
  if (truncate) res.write('', () => res.destroy());
}

function syncRecords(body: unknown, stored: Map<string, unknown>) {
  if (!isObject(body) || !Array.isArray(body.records)) throw new RequestError(400, 'invalid_sync_batch');
  let syncedThrough = 0;
  const results = body.records.map((record: unknown) => {
    const { id, seq } = isObject(record) ? record : {};
    const device = typeof id === 'string' && /^(dev_[0-9A-Z]{26}):\d+$/.exec(id)?.[1];
    if (!device || typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0 || id !== `${device}:${seq}`) {
      return {
        ...(typeof id === 'string' && id.length > 0 ? { id } : {}),
        status: 'rejected',
        flags: ['invalid_record'],
      };
    }
    syncedThrough = Math.max(syncedThrough, seq);
    if (stored.has(id)) return { id, status: 'duplicate' };
    stored.set(id, record);
    return { id, status: 'accepted', flags: [] };
  });
  return { results, syncedThrough };
}

function routeFor(method: string, path: string): Fault['route'] | undefined {
  if (['GET', 'HEAD'].includes(method) && path === '/healthz') return 'health';
  if (method === 'GET' && path === API_PREFIX + deviceLibraryPath()) return 'library';
  if (['GET', 'HEAD'].includes(method) && path.startsWith(`${DEVICE_PREFIX}/files/`)) return 'download';
  if (method === 'POST' && path === `${API_PREFIX}/devices/pair/claim`) return 'claim';
  if (method === 'POST' && path === `${DEVICE_PREFIX}/sync`) return 'sync';
  if (method === 'GET' && path === `${DEVICE_PREFIX}/state`) return 'state';
  return undefined;
}

/** A loopback-only handheld API for integration tests and local device emulation. */
export async function startFakeHandheldApi(options: FakeApiOptions): Promise<FakeApi> {
  const { host = '127.0.0.1', port = 0, tls } = options;
  if (host !== '127.0.0.1') throw new Error('Fake handheld API requires host 127.0.0.1');

  let faults = parseFaults(options.faults ?? []);
  const devices = new Map<string, HandheldLibrary['device'] | undefined>(
    options.deviceTokens?.map((token) => [token, undefined]),
  );
  const claimTokens = new Set(options.claimTokens);
  const usedClaims = new Set<string>();
  const expiredClaims = new Set(options.expiredClaimTokens);
  const records = new Map<string, unknown>();
  const entries: LogEntry[] = [];
  let snapshot: Awaited<ReturnType<typeof buildLibrary>> | undefined;

  function findFault(route: Fault['route'], method: string, query: string | null): Fault | undefined {
    const applicable = (kind: Fault['kind']) =>
      (kind !== 'truncate' && kind !== 'badsha') || (route === 'download' && method === 'GET');
    if (isOneOf(faultKinds, query) && applicable(query)) return { route, kind: query };
    return faults.find((fault) => (fault.route === route || fault.route === '*') && applicable(fault.kind));
  }

  function consumeFault(fault: Fault | undefined): Fault | undefined {
    if (fault?.times === 0) return undefined;
    if (fault?.times !== undefined && --fault.times === 0) faults = faults.filter((queued) => queued !== fault);
    return fault;
  }

  async function handle(req: IncomingMessage, res: ServerResponse, entry: LogEntry, request: URL, token?: string) {
    const { method, path } = entry;
    const reply = (status: number, body: unknown) => json(res, entry, status, body);
    if (method === 'GET' && path === '/__log') return reply(200, entries.slice(0, -1));
    if (path === '/__fault') {
      if (method === 'POST') {
        const body = await readBody(req);
        faults = parseFaults(isObject(body) ? body.faults : undefined);
        return reply(200, { ok: true });
      }
      if (method === 'DELETE') {
        faults = [];
        return reply(200, { ok: true });
      }
    }

    const route = routeFor(method, path);
    if (!route) return reply(404, { error: 'not_found' });
    const pending = findFault(route, method, request.searchParams.get('fault'));
    const bodyFault = pending?.kind === 'truncate' || pending?.kind === 'badsha' ? pending : undefined;
    const fault = bodyFault ? undefined : consumeFault(pending);
    entry.fault = fault?.kind ?? null;
    switch (fault?.kind) {
      case '500':
      case '404':
      case '401':
        return reply(Number(fault.kind), { error: 'injected' });
      case 'drop':
        res.destroy();
        return;
      case 'slow': {
        const controller = new AbortController();
        res.once('close', () => controller.abort());
        await delay(fault.ms ?? 5000, undefined, { signal: controller.signal });
        break;
      }
    }

    if (path.startsWith(DEVICE_PREFIX) && !entry.auth) return reply(401, { error: 'unauthorized' });
    if (route === 'health') return reply(200, { ok: true });
    if (!snapshot) return reply(503, { error: 'initializing' });
    const { library, files } = snapshot;
    const apiBase = url + API_PREFIX;

    switch (route) {
      case 'claim': {
        const body = await readBody(req);
        if (!isObject(body) || typeof body.claimToken !== 'string') return reply(401, { error: 'unauthorized' });
        if (usedClaims.has(body.claimToken)) return reply(409, { error: 'claim_token_used' });
        if (expiredClaims.has(body.claimToken)) return reply(410, { error: 'claim_token_expired' });
        if (!claimTokens.has(body.claimToken)) return reply(401, { error: 'unauthorized' });
        if (typeof body.publicKey !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(body.publicKey)) {
          return reply(422, { error: 'invalid_public_key' });
        }
        const deviceSchema = handheldLibrarySchema.shape.device;
        const name = typeof body.name === 'string' ? body.name.trim() : undefined;
        if (name === undefined || name.length > 60) return reply(422, { error: 'invalid_device' });
        const device = deviceSchema.safeParse({
          deviceId: body.deviceId,
          name: name.slice(0, deviceSchema.shape.name.maxLength ?? undefined),
        });
        if (!device.success || !device.data.deviceId.startsWith('dev_')) {
          return reply(422, { error: 'invalid_device' });
        }
        const { deviceId } = device.data;
        const deviceToken = `ogd1.${deviceId}.${randomBytes(32).toString('base64url')}`;
        usedClaims.add(body.claimToken);
        devices.set(deviceToken, device.data);
        return reply(200, {
          deviceToken,
          deviceId,
          userId: 'u_fake',
          displayName: library.account.displayName,
          apiBase,
        });
      }
      case 'library': {
        const target = request.searchParams.get('target');
        if (target !== null && target !== library.target) return reply(422, { error: 'target_mismatch' });
        const { generatedAt, ...fields } = library;
        const device = (token && devices.get(token)) || library.device;
        const data = { ...fields, device };
        const etag = `W/"${createHash('sha256').update(JSON.stringify(data)).digest('hex')}"`;
        res.setHeader('ETag', etag);
        res.setHeader('Cache-Control', 'private, max-age=0');
        if (matchesIfNoneMatch(req, etag)) {
          entry.status = 304;
          res.writeHead(304).end();
          return;
        }
        return reply(200, { ...data, generatedAt });
      }
      case 'download': {
        const file = files.get(path);
        if (!file) return reply(404, { error: 'not_in_library' });
        return download(req, res, entry, file, (includesLastByte) =>
          bodyFault?.kind === 'truncate' || (bodyFault?.kind === 'badsha' && includesLastByte)
            ? consumeFault(bodyFault)
            : undefined,
        );
      }
      case 'sync':
        return reply(200, syncRecords(await readBody(req), records));
      case 'state': {
        const ids = request.searchParams.get('games')?.split(',');
        const games = library.games
          .filter(({ gameId }) => !ids || ids.includes(gameId))
          .map(({ gameId, releaseId }) => ({
            gameId,
            latestReleaseId: releaseId ?? null,
            updateUrl: null,
            saves: [],
            bests: [],
          }));
        return reply(200, { games, profiles: [] });
      }
    }
  }

  const protocol = tls ? 'https' : 'http';
  const listener: RequestListener = (req, res) => {
    const request = URL.parse(req.url ?? '/', `${protocol}://${host}`);
    if (!request) {
      res.writeHead(400).end();
      return;
    }
    const token = /^Bearer (ogd1\..+)$/i.exec(req.headers.authorization ?? '')?.[1];
    const entry: LogEntry = {
      method: req.method ?? '',
      path: request.pathname,
      range: req.headers.range ?? null,
      auth: token !== undefined && devices.has(token),
      status: null,
      bytes: 0,
      fault: null,
      at: new Date().toISOString(),
    };
    entries.push(entry);
    void handle(req, res, entry, request, token).catch((error: unknown) => {
      if (res.destroyed) return;
      if (res.headersSent) {
        res.destroy();
      } else if (error instanceof RequestError) {
        if (error.status === 413) res.setHeader('Connection', 'close');
        json(res, entry, error.status, { error: error.message });
      } else {
        json(res, entry, 500, { error: 'internal_error' });
      }
    });
  };
  const server = tls ? createHttpsServer(tls, listener) : createHttpServer(listener);
  const sockets = new Set<Socket>();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  const close = () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
      // HTTP connection tracking starts only after a TLS handshake finishes.
      for (const socket of sockets) socket.destroy();
    });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const url = `${protocol}://${host}:${(server.address() as AddressInfo).port}`;
  const setLibrary = async (input: FakeLibraryInput) => {
    const next = await buildLibrary(url, input);
    const gameIds = new Set(next.library.games.map(({ gameId }) => gameId));
    const nextFilesByPath = new Map([...next.files.values()].map((file) => [file.path, file]));
    // Devices can resume previously advertised archives while the game or runtime remains available.
    for (const [path, file] of snapshot?.files ?? []) {
      const available = file.gameId ? gameIds.has(file.gameId) : next.library.runtime !== null;
      const replacement = nextFilesByPath.get(file.path);
      if (available && !next.files.has(path) && (!replacement || replacement.sha256 === file.sha256)) {
        next.files.set(path, replacement ? { ...file, stats: replacement.stats } : file);
      }
    }
    snapshot = next;
  };
  try {
    await setLibrary(options.library);
  } catch (error) {
    await close();
    throw error;
  }
  return {
    url,
    apiBase: url + API_PREFIX,
    setLibrary,
    setFaults: (value) => {
      faults = parseFaults(value);
    },
    log: () => entries.map((entry) => ({ ...entry })),
    synced: () => new Map(records),
    close,
  };
}

async function main(args: string[]): Promise<void> {
  const options = await parseFakeApiArgs(args);
  // eslint-disable-next-line no-restricted-properties -- This test CLI reads a fault fixture, outside deployed service config.
  const rawFaults = process.env.OGM_FAKE_FAULT;
  const faults = parseFaults(
    rawFaults
      ? rawFaults.split(',').map((item) => {
          const [route, kind] = item.split(':');
          return { route, kind };
        })
      : [],
  );
  const api = await startFakeHandheldApi({ ...options, faults });
  process.stdout.write(JSON.stringify({ url: api.url, apiBase: api.apiBase }) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main(process.argv.slice(2)).catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
