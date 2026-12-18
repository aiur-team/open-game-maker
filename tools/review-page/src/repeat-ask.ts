import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Prefix for a relayed note that repeats an earlier ask on the same ticket (gm-design-review, "A repeat ask or one family member becomes a check first"). */
export const REPEAT_ASK_TAG = 'Repeat ask: make a check across every variant against the approved reference.';

// The creator saying so himself ("ive asked ... like 10 times") marks a repeat with no earlier note to match.
const SAYS_REPEAT =
  /\b((i'?ve|i have|i already|already) (asked|said|told)|asked (for )?(this|these|that|it) (before|already)|(like|about|over) \d+ times|so many times|keep asking|still struggl\w*)\b/i;

const STOP = new Set(
  'the and for are but not you all any can had her was one our out has him his how its may new now old see two way who did get let put say she too use that this these those with from have they them then than what when where which will would could should make made into also just like look looks more most much very some such only same your there their here been were about over under ive dont im'.split(
    ' ',
  ),
);

function words(text: string): Set<string> {
  return new Set(
    (text.toLowerCase().match(/[a-z]{3,}/g) ?? [])
      .filter((word) => !STOP.has(word))
      .map((word) => word.replace(/s$/, '')),
  );
}

/** A note repeats when it says so, or shares at least three content words and half of the longer note with an earlier one. */
export function isRepeatAsk(note: string, earlier: readonly string[]): boolean {
  if (!note.trim()) return false;
  if (SAYS_REPEAT.test(note)) return true;
  const current = words(note);
  return earlier.some((previous) => {
    const before = words(previous);
    const shared = [...current].filter((word) => before.has(word)).length;
    return shared >= 3 && shared * 2 >= Math.max(current.size, before.size);
  });
}

type Asked = {
  repo: string;
  source?: string;
  ticket: number;
  label?: string;
  note?: string;
  notes?: Record<string, string>;
};

const ledger = (state: string) => join(state, 'asks.json');
const ticketKey = (pick: Asked) => `${pick.repo}:${pick.source ?? ''}#${pick.ticket}`;
const askOf = (pick: Asked) => [pick.note, ...Object.values(pick.notes ?? {})].filter(Boolean).join(' ');

// Tagging is advisory: an unreadable ledger must never stop a pick from reaching its worker.
function readAsks(state: string): Record<string, string[]> {
  try {
    return existsSync(ledger(state))
      ? (JSON.parse(readFileSync(ledger(state), 'utf8')) as Record<string, string[]>)
      : {};
  } catch {
    console.error('asks.json unreadable; relaying without repeat tags');
    return {};
  }
}

/** The relayed words, prefixed with the repeat tag when this ticket already had the same ask relayed. */
export function relayWords(state: string, pick: Asked): string {
  const words = [pick.label, pick.note].filter(Boolean).join('. ');
  return isRepeatAsk(askOf(pick), readAsks(state)[ticketKey(pick)] ?? []) ? `${REPEAT_ASK_TAG} ${words}` : words;
}

/** Record a delivered note so a later relay on the same ticket can recognise the repeat. Never throws. */
export function rememberAsk(state: string, pick: Asked): void {
  const ask = askOf(pick);
  if (!ask.trim()) return;
  try {
    const asks = readAsks(state);
    (asks[ticketKey(pick)] ??= []).push(ask);
    const temp = `${ledger(state)}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify(asks, null, 2), { mode: 0o600 });
    renameSync(temp, ledger(state));
  } catch {
    console.error(`Could not record the ask for ${ticketKey(pick)}`);
  }
}

/** Post the pick's relay comment (tagged when it repeats an earlier ask), then remember the ask for later picks. */
export function relayNote(state: string, pick: Asked & { key: string }, post: (text: string) => void): void {
  post(`Review-page pick, ${pick.key}: ${relayWords(state, pick)}`);
  rememberAsk(state, pick);
}
