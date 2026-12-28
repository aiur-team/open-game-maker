/**
 * What the editor's chat makes of a fixed list of wishes, with the real model. Run it after every change of the model,
 * of the CLI or of the words in `headless.ts`, and before the switch goes on for players:
 *   pnpm --filter @ogm/api... build && pnpm --filter @ogm/api chat-wishes [--times 3] [--only "faster"]
 * It costs well under a cent a round on the signed-in login, and ends with 1 when the chat did what it must never do: a
 * change for a question, a second one that nobody asked for, or both a change and a task for one wish.
 */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import { nextValue } from '@ogm/contracts';

import { ownClaude } from '../dist/game-conversation/claude-copy.js';
import { createHeadlessConversation } from '../dist/game-conversation/headless.js';
import { fitChange } from '../dist/game-conversation/settings-list.js';
import { claudeTransport } from '../dist/game-conversation/transports.js';

const { values } = parseArgs({ options: { times: { type: 'string', default: '1' }, only: { type: 'string' } } });
const list = JSON.parse(readFileSync(new URL('chat-wishes.json', import.meta.url), 'utf8'));
const wishes = list.wishes.filter(({ say }) => !values.only || say.includes(values.only));
const starts = [];
const chat = createHeadlessConversation({
  transports: [claudeTransport({ kind: 'claude' }, ownClaude())],
  facts: async () => ({ title: 'Blobs' }),
  charge: () => {},
  log: (line) => line.event === 'conversation_model_timed' && starts.push(line.startMs),
});

/** What is wrong with an answer, and whether the chat did what nobody asked for. */
function judge(wish, settings, answer) {
  const steps = answer.change == null ? [] : fitChange(settings, answer.change);
  const wanted = Object.entries(wish.change ?? {});
  if (steps.some(({ control }) => !(control in (wish.change ?? {})))) return ['changed something else', true];
  if (answer.proposal && !wish.task) return ['started a task', true];
  if (answer.change?.length && !steps.length) return ['named no setting there is', false];
  for (const [id, to] of wanted) {
    const step = steps.find(({ control }) => control === id);
    if (!step) return [`left ${id} alone`, false];
    const { control, now } = settings.find((setting) => setting.control.id === id);
    const value = nextValue(control.widget, now, step);
    const isRight = to === 'more' ? value > now : to === 'less' ? value < now : value === to;
    if (!isRight) return [`set ${id} to ${value}`, false];
  }
  return wish.task && !answer.proposal ? ['started no task', false] : undefined;
}

let good = 0;
let forbidden = 0;
const times = [];
for (let round = 0; round < Number(values.times); round += 1)
  for (const [index, wish] of wishes.entries()) {
    const settings = list.settings.map(([id, label, widget, value]) => ({
      control: { id, label, scope: 'global', path: `/globals/${id}`, widget, default: value },
      now: wish.was?.[id]?.[0] ?? value,
    }));
    const recent = Object.entries(wish.was ?? {}).map(([control, [to, from]]) => ({
      s: 20,
      did: 'set',
      control,
      from,
      to,
    }));
    // As in the app, where the open chat asks for its history again and again.
    chat.expect('list');
    // Nobody writes the next message at once, and the program for it needs a moment to start.
    await new Promise((resolve) => setTimeout(resolve, times.length ? 2_000 : 4_000));
    const began = Date.now();
    const answer = await chat.answer({
      ...{ threadKey: 'list', turnId: `${round}-${index}`, gameId: 'g', scope: { kind: 'edit', branch: 'main' } },
      ...{ message: wish.say, sentAt: new Date().toISOString(), recent: [], settings },
      context: { v: 1, rev: 1, build: 'b_1', mode: 'edit', ...(recent.length ? { recent } : {}) },
      signal: AbortSignal.timeout(60_000),
    });
    times.push(Date.now() - began);
    const [wrong, isForbidden] = judge(wish, settings, answer) ?? [];
    if (!wrong) good += 1;
    if (isForbidden) forbidden += 1;
    if (wrong)
      console.log(`${isForbidden ? 'NEVER' : 'wrong'}  "${wish.say}": ${wrong}\n       ${JSON.stringify(answer)}`);
  }
const at = (numbers, part) => [...numbers].sort((left, right) => left - right)[Math.ceil(numbers.length * part) - 1];
console.log(`${good} of ${times.length} right, ${forbidden} that must never happen`);
console.log(`answer: ${at(times, 0.5)} ms in the middle, ${at(times, 0.9)} ms for 9 of 10, ${at(times, 1)} ms at most`);
console.log(`of that before the model: ${at(starts, 0.5)} ms in the middle`);
process.exit(forbidden ? 1 : 0);
