import type { LogLine } from '../app/types.js';
import { BackendFailed, BackendRefused, type PromptImage, type Transport } from './transports.js';

// Rough API-equivalent price for a CLI that reports no cost: ~4 characters a token, $5 per million tokens.
export const estimateMicroUsd = (characters: number) => Math.ceil(characters / 4) * 5;
// An attached image counts as about 1,600 tokens of input.
const IMAGE_CHARACTERS = 6_400;

/**
 * The one tool-free model call every ticketless chat shares (the game chats and the Executor thread). Backends are
 * tried in order, so a login at its usage floor hands the call to the next; `charge` gets each attempt's cost.
 */
export function createModelCall(options: { transports: Transport[]; log: (line: LogLine) => void }) {
  return async function call(
    prompt: string,
    signal: AbortSignal,
    charge: (microUsd: number) => void,
    images?: PromptImage[],
  ) {
    let last: unknown = new Error('no_conversation_backend');
    for (const [index, transport] of options.transports.entries()) {
      const started = Date.now();
      try {
        const { text, costUsd } = await transport.run(prompt, signal, images);
        if (index > 0)
          options.log({ event: 'conversation_backend_answered', backend: transport.name, ms: Date.now() - started });
        charge(
          costUsd === undefined
            ? estimateMicroUsd(prompt.length + text.length + IMAGE_CHARACTERS * (images?.length ?? 0))
            : costUsd * 1_000_000,
        );
        return text;
      } catch (error) {
        // The message is the transport's own code, a CLI exit code or refusal subtype, or a spawn error: never model text.
        options.log({
          event: 'conversation_backend_failed',
          backend: transport.name,
          error: (error as Error).name,
          message: (error as Error).message,
          ms: Date.now() - started,
        });
        // Only a certain refusal moves on: after a timeout or crash the call may have spent, so the turn fails instead,
        // charged what the CLI reported or, failing that, the prompt's estimate.
        if (signal.aborted || !(error instanceof BackendRefused)) {
          charge(
            error instanceof BackendFailed && error.costUsd !== undefined
              ? error.costUsd * 1_000_000
              : estimateMicroUsd(prompt.length + IMAGE_CHARACTERS * (images?.length ?? 0)),
          );
          throw error;
        }
        last = error;
      }
    }
    throw last;
  };
}

// The first complete JSON object in the text: models wrap answers in prose or code fences, or repeat them.
export function firstObject(text: string): unknown {
  const start = text.indexOf('{');
  if (start < 0) return undefined;
  let depth = 0;
  let quoted = false;
  for (let i = start; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '\\') i += 1;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '{') depth += 1;
    else if (char === '}' && --depth === 0) {
      try {
        return JSON.parse(text.slice(start, i + 1));
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}
