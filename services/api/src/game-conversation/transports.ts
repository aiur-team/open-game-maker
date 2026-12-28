import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { cliPath } from './claude-copy.js';

/** An image shown to the model with the prompt. */
export type PromptImage = { mime: string; bytes: Uint8Array };

/** One tool-free model call: the prompt in, the model's final text out, with its cost when the CLI reports one. */
export type Transport = {
  name: string;
  run(
    prompt: string,
    signal: AbortSignal,
    images?: PromptImage[],
    /** `modelMs`: how much of the call the model itself took, when the CLI says so. The rest is the CLI's own start. */
  ): Promise<{ text: string; costUsd?: number; modelMs?: number }>;
};

/** The backend certainly produced no answer (it could not start or reported its own refusal, such as a usage floor). */
export class BackendRefused extends Error {
  override name = 'BackendRefused';
}

/** The call failed after the model may have run; `costUsd` is what the CLI reported spending, when it did. */
export class BackendFailed extends Error {
  override name = 'BackendFailed';
  constructor(
    message: string,
    readonly costUsd?: number,
  ) {
    super(message);
  }
}

export type Backend = { kind: 'claude' | 'codex'; home?: string };

/** `claude,codex:/path/to/codex-home`: the order to try, each with an optional login home. */
export function parseBackends(raw: string): Backend[] {
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [kind, ...rest] = entry.split(':');
      if (kind !== 'claude' && kind !== 'codex') throw new Error(`unknown conversation backend: ${kind}`);
      const home = rest.join(':');
      return home ? { kind, home } : { kind };
    });
}

// Only what the CLI needs to find its login: never the API's environment, its secrets or a provider key.
function cliEnv(login: Record<string, string | undefined>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: cliPath(),
    HOME: homedir(),
  };
  for (const [name, value] of Object.entries(login)) if (value !== undefined) env[name] = value;
  return env;
}

/**
 * Runs a CLI in an empty scratch directory and resolves with its stdout once `done` accepts it or the process exits.
 * The whole process group is stopped afterwards: a login's session hooks can keep the CLI alive after it answers.
 */
export function runCli(
  bin: string,
  args: string[],
  input: { stdin: string; env: NodeJS.ProcessEnv; cwd: string; signal: AbortSignal; done?: (out: string) => boolean },
): Promise<{ stdout: string; code: number | null }> {
  return new Promise((resolve, reject) => {
    if (input.signal.aborted) return reject(input.signal.reason);
    const child = spawn(bin, args, {
      cwd: input.cwd,
      env: input.env,
      detached: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    let stdout = '';
    let settled = false;
    const stop = () => {
      try {
        if (!child.pid) return;
        process.kill(-child.pid, 'SIGTERM');
        // A hook that ignores SIGTERM must not outlive the turn.
        const pid = child.pid;
        setTimeout(() => {
          try {
            process.kill(-pid, 'SIGKILL');
          } catch {
            /* already gone */
          }
        }, 3_000).unref();
      } catch {
        /* already gone */
      }
    };
    const finish = (error: unknown, code: number | null = null) => {
      if (settled) return;
      settled = true;
      input.signal.removeEventListener('abort', onAbort);
      stop();
      if (error) reject(error);
      else resolve({ stdout, code });
    };
    const onAbort = () => finish(input.signal.reason ?? new Error('aborted'));
    input.signal.addEventListener('abort', onAbort, { once: true });
    child.on('error', (error) => finish(new BackendRefused(error.message)));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
      if (input.done?.(stdout)) finish(null);
    });
    child.on('close', (code) => finish(null, code));
    child.stdin.on('error', () => undefined);
    child.stdin.end(input.stdin);
  });
}

async function inScratch<T>(work: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'ogm-conversation-'));
  try {
    return await work(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const parsesAsJson = (out: string) => {
  try {
    JSON.parse(out.trim());
    return true;
  } catch {
    return false;
  }
};

// The in-turn budget fence: the CLI stops a turn that would cost more than this (API-equivalent dollars).
const MAX_TURN_USD = '0.05';
const SYSTEM =
  'You answer chat messages inside Open Game Maker, a game maker app. Follow the instructions in the message.';

// Isolated like executor/mock-broker.py look(): no tools, no MCP servers, no user settings, no saved session; safe mode
// also drops the login's CLAUDE.md, skills and hooks, and the system prompt replaces the coding-agent one.
// With images the prompt goes in as one stream-json user message, the images as content blocks before the words; the
// CLI then reports in stream-json too, and its last `result` line is the same object the plain JSON output gives.
function streamedPrompt(prompt: string, images: PromptImage[]): string {
  const content = [
    ...images.map((image) => ({
      type: 'image',
      source: { type: 'base64', media_type: image.mime, data: Buffer.from(image.bytes).toString('base64') },
    })),
    { type: 'text', text: prompt },
  ];
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`;
}

function streamedResult(out: string): unknown {
  for (const line of out.trim().split('\n').reverse()) {
    try {
      const parsed = JSON.parse(line) as { type?: unknown };
      if (parsed.type === 'result') return parsed;
    } catch {
      /* a partial or non-JSON line */
    }
  }
  return undefined;
}

export function claudeTransport(
  backend: Backend,
  bin: string | (() => Promise<string>) = 'claude',
  model = 'haiku',
): Transport {
  const args = ['-p', '--safe-mode', '--setting-sources', 'project', '--strict-mcp-config', '--no-session-persistence'];
  return {
    name: 'claude',
    run: (prompt, signal, images = []) =>
      inScratch(async (cwd) => {
        const streamed = images.length > 0;
        const { stdout } = await runCli(
          typeof bin === 'string' ? bin : await bin(),
          [
            ...args,
            '--tools',
            '',
            '--system-prompt',
            SYSTEM,
            '--max-budget-usd',
            MAX_TURN_USD,
            '--model',
            model,
            ...(streamed
              ? ['--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose']
              : ['--output-format', 'json']),
          ],
          {
            stdin: streamed ? streamedPrompt(prompt, images) : prompt,
            // No self-update mid-turn: an npm reinstall of the CLI can make the binary vanish under a running chat (#3500).
            env: cliEnv({ CLAUDE_CONFIG_DIR: backend.home, DISABLE_AUTOUPDATER: '1' }),
            cwd,
            signal,
            done: streamed ? (out) => streamedResult(out) !== undefined : parsesAsJson,
          },
        );
        let out: {
          is_error?: boolean;
          subtype?: unknown;
          result?: unknown;
          total_cost_usd?: unknown;
          duration_api_ms?: unknown;
        };
        try {
          out = (streamed ? streamedResult(stdout) : JSON.parse(stdout.trim())) as typeof out;
          if (!out) throw new Error('no result');
        } catch {
          throw new Error('claude_turn_failed');
        }
        // A refusal such as a usage floor costs nothing; an error that spent (the budget fence) is no refusal.
        const cost = typeof out.total_cost_usd === 'number' ? out.total_cost_usd : 0;
        if (out.is_error && cost > 0) throw new BackendFailed('claude_turn_failed', cost);
        if (out.is_error)
          throw new BackendRefused(`claude_turn_refused${typeof out.subtype === 'string' ? ` ${out.subtype}` : ''}`);
        if (typeof out.result !== 'string') throw new Error('claude_turn_failed');
        return {
          text: out.result,
          ...(typeof out.total_cost_usd === 'number' ? { costUsd: out.total_cost_usd } : {}),
          ...(typeof out.duration_api_ms === 'number' ? { modelMs: out.duration_api_ms } : {}),
        };
      }),
  };
}

// A read-only sandbox still lets the shell read any file the API user can (its env secrets included), so the shell
// and every other agent feature is off: the model only writes its answer. No config.toml, so no MCP servers either,
// and no AGENTS.md from whatever repository the scratch directory sits in.
const CODEX_OFF = [
  'shell_tool',
  'unified_exec',
  'view_image',
  'image_generation',
  'apps',
  'plugins',
  'computer_use',
  'browser_use',
  'in_app_browser',
  'multi_agent',
];

export function codexTransport(backend: Backend, bin = 'codex'): Transport {
  return {
    name: 'codex',
    run: (prompt, signal, images = []) =>
      inScratch(async (cwd) => {
        const out = join(cwd, 'answer.txt');
        const files = await Promise.all(
          images.map(async (image, index) => {
            const file = join(
              cwd,
              `image-${index + 1}.${image.mime.split('/')[1]?.replace(/[^a-z0-9]/gu, '') || 'img'}`,
            );
            await writeFile(file, image.bytes);
            return file;
          }),
        );
        const { code } = await runCli(
          bin,
          [
            'exec',
            '--skip-git-repo-check',
            '--ephemeral',
            '--ignore-user-config',
            '--sandbox',
            'read-only',
            '--color',
            'never',
            '-c',
            'model_reasoning_effort="low"',
            '-c',
            'web_search="disabled"',
            '-c',
            'project_doc_max_bytes=0',
            ...CODEX_OFF.flatMap((feature) => ['--disable', feature]),
            // Attached to the prompt itself: the image tools stay off.
            ...files.map((file) => `--image=${file}`),
            '-o',
            out,
            '-',
          ],
          { stdin: prompt, env: cliEnv({ CODEX_HOME: backend.home }), cwd, signal },
        );
        const text = await readFile(out, 'utf8').catch(() => '');
        if (code !== 0 || !text.trim()) throw new Error(`codex_turn_failed exit=${code}`);
        return { text };
      }),
  };
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}

/** The login's own email and name, which its CLI shows the model and no chat answer may repeat. */
export function loginIdentity(backend: Backend): string[] {
  if (backend.kind === 'claude') {
    const file = backend.home ? join(backend.home, '.claude.json') : join(homedir(), '.claude.json');
    const account = (readJson(file) as { oauthAccount?: Record<string, unknown> } | undefined)?.oauthAccount;
    return [account?.emailAddress, account?.fullName, account?.displayName].filter(
      (value): value is string => typeof value === 'string' && value.length > 0,
    );
  }
  const auth = readJson(join(backend.home ?? join(homedir(), '.codex'), 'auth.json')) as
    { tokens?: { id_token?: unknown } } | undefined;
  const token = auth?.tokens?.id_token;
  if (typeof token !== 'string') return [];
  try {
    const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as {
      email?: unknown;
      name?: unknown;
    };
    return [claims.email, claims.name].filter((value): value is string => typeof value === 'string' && value !== '');
  } catch {
    return [];
  }
}

export function transportFor(backend: Backend, claude: () => Promise<string>): Transport {
  return backend.kind === 'claude' ? claudeTransport(backend, claude) : codexTransport(backend);
}
