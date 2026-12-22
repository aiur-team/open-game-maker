import { blocksTarget } from './blocks-bot.mjs';
import { pairsTarget } from './pairs-bot.mjs';

/* Observe the real bridge's seat snapshots; never change the game's state or send a test request. */
export async function install(context) {
  await context.addInitScript(() => {
    const send = MessagePort.prototype.postMessage;
    const seen = [];
    const boards = new Map();
    const facts = { landed: {}, rewinds: 0, resyncs: 0, sums: {}, fps: [] };
    window.__gmQaAttacks = seen;
    window.__gmQaBoards = boards;
    window.__gmQaFacts = facts;
    const count = (text, code) => (typeof text === 'string' ? [...text].filter((cell) => cell === code).length : 0);
    MessagePort.prototype.postMessage = function (...args) {
      try {
        const envelope = typeof args[0] === 'string' ? JSON.parse(args[0]) : args[0];
        const payload = envelope?.payload;
        if (envelope?.t === 'net.recovery') facts.resyncs += 1;
        if (envelope?.t === 'net.checksum' && payload.scope === 'shared')
          facts.sums[`${payload.epoch}:${payload.tick}`] = payload.sum;
        if (envelope?.t === 'net.state' && typeof payload?.data === 'string') {
          const snapshot = JSON.parse(atob(payload.data));
          const seat = snapshot?.state?.seat;
          const board = snapshot?.state?.board;
          if (Number.isInteger(seat) && payload.seat === seat && board) {
            const last = boards.get(seat);
            const previous = last?.epoch === payload.epoch ? last : undefined;
            const attacks = [...(board.engine?.incoming ?? []), ...(board.engine?.pending ?? [])];
            for (const attack of attacks) {
              const strength = attack.strength ?? attack.rows;
              if (!Number.isInteger(attack.from) || attack.from === seat || !(strength > 0)) continue;
              const eventId = attack.eventId ?? `${attack.from}:${attack.rows}:${attack.landTick}`;
              const id = `${payload.epoch}:${seat}:${payload.seq}:${eventId}`;
              if (!seen.some((item) => item.id === id)) seen.push({ id, from: attack.from, to: seat });
            }
            /* Garbage can land in the same tick: the durable nuisance cells prove it reached this board. */
            const code = board.style === 'colour-pair' ? '7' : '8';
            const landed = previous ? count(board.cells, code) - count(previous.board.cells, code) : 0;
            if ((seat === 0 || seat === 1) && landed > 0) {
              const id = `${payload.epoch}:${seat}:${payload.seq}:landed`;
              if (!seen.some((item) => item.id === id)) {
                seen.push({ id, from: 1 - seat, to: seat, landed: true });
                facts.landed[payload.epoch] = (facts.landed[payload.epoch] ?? 0) + landed;
              }
            }
            /* A board's own clock only restarts with a new round, so any other step back is an older copy of it. */
            if (previous && board.ticks < previous.board.ticks && board.ticks > 60) facts.rewinds += 1;
            boards.set(seat, { epoch: payload.epoch, tick: snapshot.tick, board });
          }
        }
      } catch {
        /* Other bridge messages are not seat snapshots. */
      }
      return send.apply(this, args);
    };
    let frames = 0;
    let since = 0;
    const countFrames = (now) => {
      frames += 1;
      if (now - since >= 1000) {
        if (since) facts.fps.push(Math.round((frames * 1000) / (now - since)));
        since = now;
        frames = 0;
      }
      requestAnimationFrame(countFrames);
    };
    requestAnimationFrame(countFrames);
  });
}

export async function gameFrame(page) {
  const element = await page.locator('.game-frame iframe').elementHandle();
  const frame = await element?.contentFrame();
  if (!frame) throw new Error('game frame missing');
  return frame;
}

/** What a player sees now: the game's screen, its results, and their own board as the game last published it. */
function look(frame) {
  return frame
    .evaluate(() => {
      const flow = document.querySelector('#blobs-flow');
      const text = (name) => flow?.querySelector(name)?.textContent ?? '';
      const screen = flow?.dataset.screen ?? null;
      const own = [...(window.__gmQaBoards?.values() ?? [])].at(-1);
      const sides = [...(flow?.querySelectorAll('.results__side') ?? [])].map((side) =>
        side.getAttribute('aria-label'),
      );
      return {
        screen,
        board: own?.board,
        ...(screen === 'results'
          ? { heading: text('.results__heading'), result: `${text('.results__reason')} (${sides.join(', ')})` }
          : {}),
      };
    })
    .catch(() => ({ screen: 'loading' }));
}

function evidence(frame) {
  return frame
    .evaluate(() => ({
      attacks: window.__gmQaAttacks ?? [],
      seat: [...(window.__gmQaBoards?.keys() ?? [])][0],
      ...window.__gmQaFacts,
    }))
    .catch(() => ({ attacks: [] }));
}

/** A landing on one board that the other browser was also sent. */
function crossing(own, relayed) {
  for (const event of own.attacks) {
    const forwarded = event.landed && relayed.attacks.find((item) => item.id === event.id);
    if (forwarded && event.from === forwarded.from && event.to === forwarded.to) return [event, forwarded];
  }
}

/** The phone's own button for each key and how often to tap it: a double tap on Drop drops at once. */
const BUTTONS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'rotateCW', KeyZ: 'rotateCW', Space: 'softDrop' };
const TAPS = { KeyZ: 3, Space: 2 };

/** Put a finger on the phone's button. Playwright's own tap lifts it in the same frame, which no hand can do. */
async function tap(page, action) {
  const box = await page.locator(`button[data-action="${action}"]`).boundingBox({ timeout: 2000 });
  const finger = await page.context().newCDPSession(page);
  const touchPoints = [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }];
  await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints });
  await page.waitForTimeout(50);
  await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(40);
  await finger.detach();
}

async function press({ page, touch }, key, times = 1) {
  for (let i = 0; i < times * (touch ? (TAPS[key] ?? 1) : 1); i += 1)
    await (touch ? tap(page, BUTTONS[key]) : page.keyboard.press(key, { delay: 45 }));
}

async function playBlocks(hands, board, bot, weak) {
  const { piece, queue } = board.engine;
  const signature = `${board.cells}:${piece.id}:${JSON.stringify(queue)}`;
  if (signature !== bot.signature)
    Object.assign(bot, { signature, target: blocksTarget(board), last: '', stalls: 0, dropped: false });
  if (!bot.target || bot.dropped) return;
  const current = `${piece.orientation}:${piece.x}`;
  bot.stalls = bot.last === current ? bot.stalls + 1 : 0;
  bot.last = current;
  const placed = piece.orientation === bot.target.orientation && piece.x === bot.target.x;
  if (weak || placed || bot.stalls > 6) {
    await press(hands, 'Space');
    bot.dropped = true;
  } else if (piece.orientation !== bot.target.orientation) await press(hands, 'ArrowUp');
  else await press(hands, piece.x < bot.target.x ? 'ArrowRight' : 'ArrowLeft', Math.abs(piece.x - bot.target.x));
}

async function playPairs(hands, board, bot, weak) {
  const { pair, pairIds, outgoingTotal: sent } = board.engine;
  const signature = String(pairIds);
  if (signature !== bot.signature) {
    /* Attacks grow through a round: a two-link chain first, then three links, then four. */
    bot.fired = sent ? (bot.fired ?? 0) + Number(sent > bot.sent) : 0;
    bot.sent = sent;
    const target = pairsTarget(board, weak ? 1 : Math.min(4, 2 + bot.fired));
    if (target && weak && Math.random() < 0.15) target.column = Math.min(4, Math.max(1, 5 - target.column));
    Object.assign(bot, { signature, target, tries: 0, dropped: false });
    await hands.page.waitForTimeout(weak ? 900 : 250);
  }
  if (!bot.target || bot.dropped) return;
  const turns = (bot.target.orientation - pair.orientation + 4) % 4;
  const steps = bot.target.column - pair.pivot.column;
  if ((turns === 0 && steps === 0) || bot.tries > 3) {
    await press(hands, 'Space');
    bot.dropped = true;
    return;
  }
  bot.tries += 1;
  if (turns === 3) await press(hands, 'KeyZ');
  else await press(hands, 'ArrowUp', turns);
  await press(hands, steps < 0 ? 'ArrowLeft' : 'ArrowRight', Math.abs(steps));
  /* The board is published ten times a second. Wait to see where the pair ended up. */
  await hands.page.waitForTimeout(170);
}

/** Rows filled by a Blobs board's tallest stack. One long chain can end a Blobs round, so its loser must ease off early. */
const height = ({ cells, cols, style }) => (style === 'colour-pair' ? Math.ceil(cells.search(/0*$/u) / cols) : 0);

const filled = (board) => [...board.cells].filter((cell) => cell !== '0').length;
const kept = ({ score, ticks, cells }) => ({ score, ticks, filled: filled({ cells }) });

/** Reload a player's page mid-round, press Resume wherever it shows, and read the board they come back to. */
async function reloadPage(page, pages, board) {
  await page.reload({ waitUntil: 'domcontentloaded' });
  const until = Date.now() + 90_000;
  while (Date.now() < until) {
    for (const each of pages) {
      const resume = each.getByRole('button', { name: 'Resume', exact: true });
      if (await resume.isVisible().catch(() => false)) await resume.click({ timeout: 2000 }).catch(() => undefined);
    }
    const frame = await gameFrame(page).catch(() => undefined);
    const now = frame ? await look(frame) : {};
    if (now.screen === null && now.board) {
      await frame.locator('canvas').first().focus();
      return { before: kept(board), after: kept(now.board) };
    }
    await page.waitForTimeout(250);
  }
  return { before: kept(board) };
}

/** One player's hands: read their own screen, then press keys, until the match is over on it. */
async function pilot(page, match, me) {
  const bot = {};
  const hands = { page, touch: match.touch && me === 1 };
  let round = 0;
  let playing = false;
  while (Date.now() < match.deadline) {
    const frame = await gameFrame(page).catch(() => undefined);
    const now = frame ? await look(frame) : { screen: 'loading' };
    if (now.heading) {
      playing = false;
      match.results[me].set(now.heading, now.result);
      if (now.heading === 'Match over') return;
    } else if (now.screen === null && now.board) {
      if (!playing) {
        playing = true;
        round += 1;
        match.roundAt[me] = Date.now();
        await frame.locator('canvas').first().focus();
      }
      if (match.reload && me === 1 && !match.reloaded && filled(now.board) >= 12 && now.board.score > 0) {
        match.earlier = await evidence(frame);
        match.reloaded = await reloadPage(page, match.pages, now.board);
        continue;
      }
      match.height[me] = height(now.board);
      const weak = match.fades(me, round);
      if (now.board.engine?.pair) await playPairs(hands, now.board, bot, weak);
      else if (now.board.engine?.piece) await playBlocks(hands, now.board, bot, weak);
    }
    await page.waitForTimeout(40);
  }
}

/** Leave both end screens for the room's next lobby. */
export async function rematch(pages) {
  for (const page of pages) await (await gameFrame(page)).getByRole('button', { name: 'Rematch', exact: true }).click();
}

const median = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/**
 * Both players do their best until garbage has landed on both boards. Then the round's chosen loser fades, or as soon as
 * the other board is in trouble. The first match goes to the host and the next one to the guest. The winner gives up
 * round 2, so both sides score. In a rematch the guest plays with the phone's own buttons instead of keys.
 */
export async function play(pages, { match: index = 0, reload = false } = {}) {
  const winner = index % 2;
  const started = Date.now();
  const crossed = [undefined, undefined];
  const match = {
    pages,
    reload,
    touch: index > 0,
    earlier: {},
    deadline: started + 9 * 60_000,
    results: [new Map(), new Map()],
    roundAt: [started, started],
    height: [0, 0],
    fades(me, round) {
      const loser = round === 2 ? winner : 1 - winner;
      const seconds = (Date.now() - match.roundAt[me]) / 1000;
      return me === loser && (match.height[1 - me] >= 9 || seconds > (crossed.every(Boolean) ? 20 : 90));
    },
  };
  let own = [];
  const watch = async () => {
    own = await Promise.all(pages.map(async (page) => evidence(await gameFrame(page))));
    const relayed = await Promise.all(pages.map((page) => evidence(page.mainFrame())));
    crossed[0] ??= crossing(own[0], relayed[1]);
    crossed[1] ??= crossing(own[1], relayed[0]);
  };
  let done = false;
  const players = Promise.all(pages.map((page, me) => pilot(page, match, me))).finally(() => (done = true));
  while (!done) {
    await Promise.race([players, pages[0].waitForTimeout(1000)]);
    await watch().catch(() => undefined);
  }
  await players;
  const [host = {}, guest = {}] = own;
  /* A reloaded page starts its own record again. */
  const sums = [host.sums ?? {}, { ...match.earlier.sums, ...guest.sums }];
  const epoch = Object.keys(sums[0]).at(-1)?.split(':')[0];
  const shared = Object.keys(sums[0]).filter((key) => key.startsWith(`${epoch}:`) && key in sums[1]);
  const landed = [host.landed?.[epoch] ?? 0, (match.earlier.landed?.[epoch] ?? 0) + (guest.landed?.[epoch] ?? 0)];
  const { before, after } = match.reloaded ?? {};
  const seconds = Math.round((Date.now() - started) / 1000);
  const results = match.results.map((rounds) => [...rounds].map(([heading, result]) => `${heading}: ${result}`));
  const problems = [
    ...(crossed[0] ? [] : ['no garbage landed on the host']),
    ...(crossed[1] ? [] : ['no garbage landed on the guest']),
    ...(String(results[0]) === String(results[1]) ? [] : ['the screens disagree about a round or the winner']),
    ...(own.some(({ rewinds }) => rewinds) ? ['a board went back to an older copy'] : []),
    ...(reload && !(after?.ticks >= before?.ticks && after.score >= before.score && after.filled >= before.filled - 4)
      ? ["the reload lost the player's board or score"]
      : []),
  ];
  return {
    attacks: crossed[1] ?? crossed[0] ?? [],
    ended: match.results.map((rounds) => rounds.has('Match over')),
    problems,
    facts: {
      seconds,
      seats: own.map(({ seat }) => seat),
      fps: own.map(({ fps = [] }) => median(fps.slice(-seconds))),
      garbageLanded: landed,
      results,
      checksums: { compared: shared.length, different: shared.filter((key) => sums[0][key] !== sums[1][key]).length },
      resyncs: own.map(({ resyncs = 0 }) => resyncs),
      ...(reload ? { reload: match.reloaded } : {}),
    },
  };
}
