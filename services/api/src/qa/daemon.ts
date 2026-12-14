import { createHash, randomBytes } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, request, type Server } from 'node:http';
import { closeSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readlink, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createAiurClient, type AiurClient, type Decision } from '@ogm/aiur-client';
import { CREATOR_AUDIENCE_MARKER } from '@ogm/contracts';

import type { QaMedia } from './fixtures.js';
import { assertDaemonIsolation, openDaemonSocket, readDaemonOutput } from './daemon-boundary.js';
import { QA_DAEMON_TICKET, type QaReceived } from './state.js';

const PORT = 42181;
const DEADLINE_MS = 90_000;
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface QaReviewDaemon {
  readonly client: AiurClient;
  seed(run: string, media: QaMedia): Promise<Decision>;
  received(
    run: string,
    decisionId: string,
    gameId: string,
    roundId: string,
    dispatched: boolean,
  ): Promise<QaReceived[]>;
  stop(): Promise<void>;
}

function configuration(): string {
  return `tracker:
  kind: memory
  base_branch: main
  active_states: [todo, in-progress, rework]
  terminal_states: [done]
polling:
  interval_seconds: 5
server:
  host: 127.0.0.1
  port: ${PORT}
workspace:
  root: /work/workspaces
agent:
  kind: codex
  priority: [codex]
  relay: false
  max_concurrent_agents: 1
  max_consecutive_noop_turns: 0
  max_cpu_pressure: null
  cgroup_memory_threshold: null
  codex:
    command: /work/bin/node /fixture/daemon-worker.js
monitoring:
  disk_stop_dispatch_free_gb: 0
decisions:
  artifact_roots: [/media]
`;
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('qa_daemon_proxy_unavailable');
  return address.port;
}

// The only host listener forwards to the private Unix socket; the daemon cannot reach the host network or filesystem.
function proxy(socketPath: () => string | undefined): Server {
  return createServer((incoming, outgoing) => {
    const socket = socketPath();
    if (!socket) {
      outgoing.writeHead(503).end();
      return;
    }
    const upstream = request(
      { socketPath: socket, path: incoming.url, method: incoming.method, headers: incoming.headers },
      (res) => {
        outgoing.writeHead(res.statusCode ?? 502, res.headers);
        res.pipe(outgoing);
      },
    );
    upstream.on('error', () => {
      if (!outgoing.headersSent) outgoing.writeHead(502);
      outgoing.end();
    });
    incoming.pipe(upstream);
  });
}

async function waitFor<T>(read: () => Promise<T | undefined>, child: ChildProcess, signal?: AbortSignal): Promise<T> {
  const until = Date.now() + DEADLINE_MS;
  while (Date.now() < until) {
    signal?.throwIfAborted();
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('qa_daemon_exited');
    const result = await read();
    if (result !== undefined) return result;
    await delay(250);
  }
  throw new Error('qa_daemon_timeout');
}

// Aiur installs immutable hook directories in its private home. Make only directories in our private root writable
// before removing it; do not follow symlinks left by a child process.
async function removeSandbox(root: string): Promise<void> {
  async function unlock(dir: string): Promise<void> {
    await chmod(dir, 0o700);
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) await unlock(join(dir, entry.name));
    }
  }
  await unlock(root);
  await rm(root, { recursive: true, force: true });
}

/** Start a fresh, network-isolated development release. A failed isolation or bootstrap never falls back to a real daemon. */
export async function startQaReviewDaemon(releaseDir: string, signal?: AbortSignal): Promise<QaReviewDaemon> {
  if (!isAbsolute(releaseDir)) throw new Error('qa_daemon_release_path_invalid');
  signal?.throwIfAborted();
  const root = await mkdtemp(join(tmpdir(), 'ogm-review-daemon-'));
  const work = join(root, 'work');
  const input = join(root, 'input');
  const mediaRoot = join(root, 'media');
  const output = join(root, 'output');
  const token = `qa_${randomBytes(32).toString('hex')}`;
  const supervisor = `qa_${randomBytes(32).toString('hex')}`;
  const state = join(work, 'state', 'qa-review', 'memory');
  let socketFd: number | undefined;
  const server = proxy(() => (socketFd === undefined ? undefined : `/proc/self/fd/${socketFd}`));
  let child: ChildProcess | undefined;
  let stopping: Promise<void> | undefined;
  const stop = (force = false) => {
    if (stopping) return stopping;
    stopping = (async () => {
      server.closeAllConnections();
      server.close();
      if (socketFd !== undefined) {
        closeSync(socketFd);
        socketFd = undefined;
      }
      if (child && child.exitCode === null && child.signalCode === null) {
        const exited = new Promise<void>((resolve) => child!.once('exit', () => resolve()));
        child.kill(force ? 'SIGKILL' : 'SIGTERM');
        await Promise.race([exited, delay(force ? 1_000 : 5_000)]);
        if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL');
          await exited;
        }
      }
      await removeSandbox(root);
    })().catch((error: unknown) => {
      stopping = undefined;
      throw error;
    });
    return stopping;
  };
  try {
    await Promise.all(
      [input, mediaRoot, output, ...['home', 'project', 'state', 'bin'].map((dir) => join(work, dir))].map((dir) =>
        mkdir(dir, { recursive: true }),
      ),
    );
    await mkdir(state, { recursive: true, mode: 0o700 });
    await writeFile(join(work, 'project', 'README.md'), '# Disposable QA fixture\n');
    await writeFile(join(work, 'config.yaml'), configuration());
    await writeFile(join(work, 'secrets.json'), JSON.stringify({ token, supervisor }), { mode: 0o600 });
    const sentinel = join(root, 'host-only-sentinel');
    await writeFile(sentinel, 'host-only', { mode: 0o600 });
    await writeFile(
      join(state, 'client-tokens.json'),
      JSON.stringify([
        {
          name: 'qa',
          scope: 'write',
          hash: createHash('sha256').update(token).digest('hex'),
          created_at: new Date().toISOString(),
        },
      ]),
      { mode: 0o600 },
    );
    const port = await listen(server);
    if (port === PORT) throw new Error('qa_daemon_probe_port_conflict');
    const hostIpc = await readlink('/proc/self/ns/ipc');
    await writeFile(join(work, 'probe.json'), JSON.stringify({ hostPath: sentinel, hostPort: port, hostIpc }), {
      mode: 0o600,
    });
    const baseUrl = `http://127.0.0.1:${port}`;
    const fixtureDir = dirname(fileURLToPath(import.meta.url));
    signal?.throwIfAborted();
    child = spawn(
      '/usr/bin/bwrap',
      [
        '--unshare-user',
        '--unshare-pid',
        '--unshare-net',
        '--unshare-ipc',
        '--die-with-parent',
        '--ro-bind',
        '/usr',
        '/usr',
        '--symlink',
        'usr/lib',
        '/lib',
        '--symlink',
        'usr/lib64',
        '/lib64',
        '--symlink',
        'usr/bin',
        '/bin',
        '--proc',
        '/proc',
        '--dev',
        '/dev',
        '--tmpfs',
        '/tmp',
        '--tmpfs',
        '/run',
        '--bind',
        work,
        '/work',
        '--ro-bind',
        input,
        '/input',
        '--ro-bind',
        mediaRoot,
        '/media',
        '--bind',
        output,
        '/output',
        '--ro-bind',
        releaseDir,
        '/aiur',
        '--ro-bind',
        fixtureDir,
        '/fixture',
        '--ro-bind',
        process.execPath,
        '/work/bin/node',
        '--chdir',
        '/work/project',
        '--clearenv',
        '--setenv',
        'HOME',
        '/work/home',
        '--setenv',
        'TMPDIR',
        '/work',
        '--setenv',
        'PATH',
        '/work/bin:/usr/bin:/bin',
        '--setenv',
        'LANG',
        'C.UTF-8',
        '--setenv',
        'AIUR_BG_STATE_DIR',
        '/work/state',
        '--setenv',
        'AIUR_INSTANCE_KEY',
        'qa-review',
        '--setenv',
        'AIUR_UPGRADE_CHECK_DISABLED',
        '1',
        '--setenv',
        'ERL_FLAGS',
        '+S 2:2 +A 2',
        '/work/bin/node',
        '/fixture/daemon-namespace.js',
      ],
      { stdio: 'ignore', env: { PATH: '/usr/bin:/bin' } },
    );
    // `error` also occurs when bubblewrap is unavailable; surface it through the same fail-closed startup path.
    child.on('error', () => undefined);
    const daemonProcess = child;
    // Pin the socket inode before connecting: a sandbox-created replacement or symlink cannot redirect the proxy.
    await waitFor(
      async () => {
        try {
          socketFd = openDaemonSocket(join(output, 'daemon.sock'));
          return true;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
          throw error;
        }
      },
      daemonProcess,
      signal,
    );
    const isolation = await waitFor(
      async () => {
        try {
          return JSON.parse(await readDaemonOutput(join(output, 'isolation.json'))) as {
            hostFileHidden?: boolean;
            hostNetworkBlocked?: boolean;
            ipc?: string;
          };
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
          throw error;
        }
      },
      daemonProcess,
      signal,
    );
    assertDaemonIsolation(isolation, hostIpc);
    await waitFor(
      async () => {
        try {
          const res = await fetch(`${baseUrl}/api/v1/decisions`, {
            headers: { authorization: `Bearer ${supervisor}` },
            signal: AbortSignal.timeout(1_000),
          });
          return res.ok ? true : undefined;
        } catch {
          return undefined;
        }
      },
      daemonProcess,
      signal,
    );
    signal?.throwIfAborted();
    const issue = await fetch(`${baseUrl}/api/v1/memory/issues`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        origin: baseUrl,
        'x-aiur-request': '1',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        id: QA_DAEMON_TICKET,
        identifier: QA_DAEMON_TICKET,
        title: 'QA fixture',
        description: 'Disposable review fixture',
        state: 'todo',
        labels: [],
        blocked_by: [],
      }),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000),
    });
    if (issue.status !== 201) throw new Error('qa_daemon_memory_tracker_unavailable');
    const client = createAiurClient({ baseUrl, token, supervisorToken: supervisor });
    let lastRelease = 0;
    let seeding = false;
    return {
      client,
      async seed(run, media) {
        if (!/^[a-z0-9-]{1,40}$/u.test(run)) throw new Error('qa_daemon_run_invalid');
        if (seeding) throw new Error('qa_daemon_seed_in_progress');
        seeding = true;
        try {
          const id = randomBytes(16).toString('hex');
          // The worker's workspace can be recreated during dispatch. Do not place attachments in it until its first turn.
          await waitFor(async () => {
            try {
              await readDaemonOutput(join(output, 'ready'));
              return true;
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
              throw error;
            }
          }, daemonProcess);
          const mediaDir = join(mediaRoot, run);
          await mkdir(mediaDir, { recursive: true });
          await Promise.all([
            writeFile(join(mediaDir, 'still.png'), media.still),
            writeFile(join(mediaDir, 'clip.mp4'), media.clip),
            writeFile(join(mediaDir, 'sound.mp3'), media.audio),
          ]);
          const mediaItem = (kind: string, mime_type: string, file: string) => ({
            kind,
            mime_type,
            alt_text: `QA ${kind}`,
            locator: `/media/${run}/${file}`,
          });
          const payload = {
            kind: 'direction_checkpoint',
            authority: 'supervisor_allowed',
            reversibility: 'reversible',
            blocking: false,
            audience: 'creator',
            question: 'QA: which one?',
            context: { short_summary: 'QA review', long_context_markdown: CREATOR_AUDIENCE_MARKER },
            options: [
              { id: 'a', label: 'Picture', media: [mediaItem('image', 'image/png', 'still.png')] },
              { id: 'b', label: 'Clip', media: [mediaItem('video', 'video/mp4', 'clip.mp4')] },
              { id: 'c', label: 'Sound', media: [mediaItem('audio', 'audio/mpeg', 'sound.mp3')] },
            ],
          };
          await writeFile(join(input, `${id}.tmp`), JSON.stringify({ id, payload }));
          await rename(join(input, `${id}.tmp`), join(input, 'seed.json'));
          const response = await waitFor(async () => {
            try {
              return JSON.parse(await readDaemonOutput(join(output, `${id}.json`))) as {
                ok?: boolean;
                result?: { decision_id?: string };
              };
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
              throw error;
            }
          }, daemonProcess);
          await rm(join(input, 'seed.json'), { force: true });
          if (!response.ok || !response.result?.decision_id) throw new Error('qa_daemon_seed_failed');
          const decision = await client.decision(response.result.decision_id);
          if (decision.ticket.identifier !== QA_DAEMON_TICKET) throw new Error('qa_daemon_ticket_mismatch');
          return decision;
        } finally {
          seeding = false;
        }
      },
      async received(_run, decisionId, gameId, roundId, dispatched) {
        const decision = await client.decision(decisionId);
        const answer = decision.active_answer ?? decision.answer;
        const received: QaReceived[] = [];
        if (answer)
          received.push({
            kind: 'answer',
            at: new Date().toISOString(),
            ticket: QA_DAEMON_TICKET,
            decisionId,
            ...(answer.selected_option_id ? { option: answer.selected_option_id } : {}),
            ...(answer.custom_response ? { response: answer.custom_response } : {}),
          });
        const marker = `<!-- gm-review-verdict:${roundId} -->`;
        let turns = '';
        try {
          turns = await readDaemonOutput(join(output, 'delivered.ndjson'));
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        const reason = turns
          .split('\n')
          .slice(0, -1) // Ignore an incomplete append while the worker is writing its current line.
          .map((line) => JSON.parse(line) as string)
          .find((line) => line.includes(marker));
        if (reason) {
          await rm(join(input, 'release'), { force: true });
          const digest = createHash('sha256')
            .update(`${gameId}:${QA_DAEMON_TICKET}:${roundId}:${marker}`)
            .digest('hex');
          received.push({
            kind: 'rework',
            at: new Date().toISOString(),
            ticket: QA_DAEMON_TICKET,
            key: `review-round:${digest}`,
            reason,
          });
        } else if (dispatched && Date.now() - lastRelease > 5_000) {
          lastRelease = Date.now();
          await writeFile(join(input, 'release.tmp'), randomBytes(16).toString('hex'));
          await rename(join(input, 'release.tmp'), join(input, 'release'));
        }
        return received;
      },
      stop: () => stop(),
    };
  } catch (error) {
    await stop(signal?.aborted);
    throw error;
  }
}
