import { blocksTarget } from './blocks-bot.mjs';

/* Observe the real bridge's seat snapshots; never change the game's state or send a test request. */
export async function install(context) {
  await context.addInitScript(() => {
    const send = MessagePort.prototype.postMessage;
    const seen = [];
    const boards = new Map();
    window.__gmQaAttacks = seen;
    window.__gmQaBoards = boards;
    MessagePort.prototype.postMessage = function (...args) {
      try {
        const envelope = typeof args[0] === 'string' ? JSON.parse(args[0]) : args[0];
        if (envelope?.t === 'net.state' && typeof envelope.payload?.data === 'string') {
          const payload = envelope.payload;
          const snapshot = JSON.parse(atob(payload.data));
          const seat = snapshot?.state?.seat;
          const board = snapshot?.state?.board;
          if (Number.isInteger(seat) && payload.seat === seat && board) {
            const previous = boards.get(seat);
            const attacks = [...(board.engine?.incoming ?? []), ...(board.engine?.pending ?? [])];
            for (const attack of attacks) {
              const strength = attack.strength ?? attack.rows;
              if (!Number.isInteger(attack.from) || attack.from === seat || !(strength > 0)) continue;
              const eventId = attack.eventId ?? `${attack.from}:${attack.rows}:${attack.landTick}`;
              const id = `${payload.epoch}:${seat}:${payload.seq}:${eventId}`;
              if (!seen.some((item) => item.id === id)) seen.push({ id, from: attack.from, to: seat });
            }
            /* Blocks can land garbage in the same tick: the durable nuisance cells prove it reached this board. */
            const count = (text) => (typeof text === 'string' ? [...text].filter((cell) => cell === '8').length : 0);
            if ((seat === 0 || seat === 1) && previous && count(board.cells) > count(previous.board.cells)) {
              const id = `${payload.epoch}:${seat}:${payload.seq}:landed`;
              if (!seen.some((item) => item.id === id)) seen.push({ id, from: 1 - seat, to: seat });
            }
            boards.set(seat, { tick: snapshot.tick, board });
          }
        }
      } catch {
        /* Other bridge messages are not seat snapshots. */
      }
      return send.apply(this, args);
    };
  });
}

async function gameFrame(page) {
  const element = await page.locator('.game-frame iframe').elementHandle();
  const frame = await element?.contentFrame();
  if (!frame) throw new Error('game frame missing');
  return frame;
}

async function observations(frame) {
  return frame
    .evaluate(() => ({
      attacks: window.__gmQaAttacks ?? [],
      boards: [...(window.__gmQaBoards?.values() ?? [])],
    }))
    .catch(() => ({ attacks: [], boards: [] }));
}

function crossing(own, other) {
  for (const event of own.values()) {
    const forwarded = other.get(event.id);
    if (forwarded && event.from === forwarded.from && event.to === forwarded.to) return [event, forwarded];
  }
}

async function playBlocks(page, frame, board, bot, lose) {
  const piece = board?.engine?.piece;
  if (!piece || board.style !== 'tetromino') return;
  const signature = `${board.cells}:${piece.id}:${JSON.stringify(board.engine.queue)}`;
  if (signature !== bot.signature) {
    bot.signature = signature;
    bot.target = blocksTarget(board);
    bot.last = '';
    bot.stalls = 0;
  }
  const target = bot.target;
  if (!target || bot.dropped === signature) return;
  const current = `${piece.orientation}:${piece.x}`;
  bot.stalls = bot.last === current ? bot.stalls + 1 : 0;
  bot.last = current;
  await frame.locator('canvas').first().focus();
  if (lose || bot.stalls > 3) {
    await page.keyboard.press('Space', { delay: 70 });
    bot.dropped = signature;
  } else if (piece.orientation !== target.orientation) await page.keyboard.press('ArrowUp', { delay: 70 });
  else if (piece.x !== target.x)
    await page.keyboard.press(piece.x < target.x ? 'ArrowRight' : 'ArrowLeft', { delay: 70 });
  else {
    await page.keyboard.press('Space', { delay: 70 });
    bot.dropped = signature;
  }
}

/** Play the default Blocks match with real keys, then top out one seat once an attack has crossed. */
export async function play(pages) {
  const own = [new Map(), new Map()];
  const relayed = [new Map(), new Map()];
  const bots = [{}, {}];
  const ended = [false, false];
  const deadline = Date.now() + 8 * 60_000;
  let matched;
  while (Date.now() < deadline && !ended.every(Boolean)) {
    await Promise.all(
      pages.map(async (page, index) => {
        const frame = await gameFrame(page);
        const [game, host] = await Promise.all([observations(frame), observations(page.mainFrame())]);
        for (const event of game.attacks) own[index].set(event.id, event);
        for (const event of host.attacks) relayed[index].set(event.id, event);
        if (
          await frame
            .getByText('Match over', { exact: true })
            .isVisible()
            .catch(() => false)
        ) {
          ended[index] = true;
          return;
        }
        if ((await frame.locator('#blobs-flow').getAttribute('data-screen')) !== null) return;
        const latest = game.boards.at(-1);
        if (latest?.board) await playBlocks(page, frame, latest.board, bots[index], Boolean(matched) && index === 1);
      }),
    );
    matched ??= crossing(own[0], relayed[1]) ?? crossing(own[1], relayed[0]);
    await pages[0].waitForTimeout(180);
  }
  return { attacks: matched ?? [], ended };
}
