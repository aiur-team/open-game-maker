import { CONTENT_RULE } from '@ogm/contracts';

import type { LogLine } from '../app/types.js';
import { BackendFailed, BackendRefused, type PromptImage, type Transport } from './transports.js';

// Rough API-equivalent price for a CLI that reports no cost: ~4 characters a token, $5 per million tokens.
export const estimateMicroUsd = (characters: number) => Math.ceil(characters / 4) * 5;
// An attached image counts as about 1,600 tokens of input.
const IMAGE_CHARACTERS = 6_400;

function reportedMicroUsd(costUsd: number | undefined): number | undefined {
  const microUsd = (costUsd ?? -1) * 1_000_000;
  return microUsd >= 0 && Number.isSafeInteger(Math.round(microUsd)) ? microUsd : undefined;
}

export type ModelCallOptions = {
  transports: Transport[];
  log: (line: LogLine) => void;
  /** Agents are stopped (#3721): no backend is asked and nothing is charged. */
  stopped?: () => boolean;
};

/**
 * The one tool-free model call every ticketless chat shares (the game chats and the Executor thread). Backends are
 * tried in order, so a login at its usage floor hands the call to the next; `charge` gets each attempt's cost.
 * Every prompt starts with the content rule, so no chat can be built without it.
 * A failed attempt without a reported cost, or an invalid cost report, carries an unknown flag with the estimate.
 */
export function createModelCall(options: ModelCallOptions) {
  return async function call(
    instructions: string,
    signal: AbortSignal,
    charge: (microUsd: number, unknown?: true) => void,
    images?: PromptImage[],
  ) {
    if (options.stopped?.()) throw new Error('paused_by_admin');
    const prompt = `${CONTENT_RULE}\n\n${instructions}`;
    let last: unknown = new Error('no_conversation_backend');
    for (const [index, transport] of options.transports.entries()) {
      const started = Date.now();
      try {
        const { text, costUsd, modelMs } = await transport.run(prompt, signal, images);
        const ms = Date.now() - started;
        if (modelMs !== undefined)
          options.log({ event: 'conversation_model_timed', backend: transport.name, ms, startMs: ms - modelMs });
        if (index > 0) options.log({ event: 'conversation_backend_answered', backend: transport.name, ms });
        const measured = reportedMicroUsd(costUsd);
        const estimate = estimateMicroUsd(prompt.length + text.length + IMAGE_CHARACTERS * (images?.length ?? 0));
        if (costUsd !== undefined && measured === undefined) charge(estimate, true);
        else charge(measured ?? estimate);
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
          const measured = error instanceof BackendFailed ? reportedMicroUsd(error.costUsd) : undefined;
          if (measured === undefined)
            charge(estimateMicroUsd(prompt.length + IMAGE_CHARACTERS * (images?.length ?? 0)), true);
          else charge(measured);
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
