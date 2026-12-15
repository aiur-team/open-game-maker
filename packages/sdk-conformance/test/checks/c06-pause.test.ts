import { describe, expect, it } from 'vitest';

import { c06Pause } from '../../src/checks/c06-pause.js';
import { fakeContext } from '../fake-session.js';

describe('C6 pause-halts', () => {
  it('passes when the tick freezes on pause and moves on resume', async () => {
    expect((await c06Pause.run(fakeContext())).status).toBe('pass');
  });

  it('rejects an external descriptor whose runtime reports a regular game', async () => {
    const ctx = fakeContext({ manifest: { capabilities: ['external-game'] } });
    ctx.open = fakeContext().open;

    const result = await c06Pause.run(ctx);

    expect(result).toMatchObject({ status: 'fail', detail: expect.stringContaining('runtime manifest') });
  });

  it('requires an external probe and detects simulation movement while the SDK tick is paused', async () => {
    const movingSimulation = (capabilities: string[]) => {
      const ctx = fakeContext({ manifest: { capabilities } });
      const open = ctx.open;
      ctx.open = async (...args) => {
        const session = await open(...args);
        const text = session.text.bind(session);
        let simulationTick = 0;
        session.text = async () => ({ ...(await text()), state: { tick: simulationTick } });
        session.idle = async () => {
          simulationTick += 1;
        };
        return session;
      };
      return ctx;
    };
    const missing = await c06Pause.run(movingSimulation(['external-game']));
    expect(missing).toMatchObject({ status: 'fail', detail: expect.stringContaining('probe') });
    const moving = await c06Pause.run(movingSimulation(['external-game', 'external-state-probe']));
    expect(moving).toMatchObject({ status: 'fail', detail: expect.stringContaining('state changed') });
  });

  it('passes an external simulation probe that freezes and resumes', async () => {
    const ctx = fakeContext({ manifest: { capabilities: ['external-game', 'external-state-probe'] } });
    const open = ctx.open;
    ctx.open = async (...args) => {
      const session = await open(...args);
      const text = session.text.bind(session);
      session.text = async () => {
        const current = await text();
        return { ...current, state: { tick: current.tick } };
      };
      return session;
    };
    const result = await c06Pause.run(ctx);
    expect(result).toMatchObject({ status: 'pass', detail: expect.stringContaining('external simulation') });
  });

  it('fails closed when an external simulation stays idle', async () => {
    const ctx = fakeContext({ manifest: { capabilities: ['external-game', 'external-state-probe'] } });
    const open = ctx.open;
    ctx.open = async (...args) => {
      const session = await open(...args);
      const text = session.text.bind(session);
      session.text = async () => ({ ...(await text()), state: { tick: 0 } });
      return session;
    };
    const result = await c06Pause.run(ctx);
    expect(result).toMatchObject({ status: 'fail', detail: expect.stringContaining('inconclusive') });
  });

  it('rejects a simulation that starts moving only after resume', async () => {
    const ctx = fakeContext({ manifest: { capabilities: ['external-game', 'external-state-probe'] } });
    const open = ctx.open;
    ctx.open = async (...args) => {
      const session = await open(...args);
      const text = session.text.bind(session);
      const resume = session.resume.bind(session);
      let resumed = false;
      session.resume = async () => {
        await resume();
        resumed = true;
      };
      session.text = async () => {
        const current = await text();
        return { ...current, state: { tick: resumed ? current.tick : 0 } };
      };
      return session;
    };
    const result = await c06Pause.run(ctx);
    expect(result).toMatchObject({ status: 'fail', detail: expect.stringContaining('before pause') });
  });
});

describe('C6 pause-halts', () => {
  it('rejects an external simulation whose pause flag changes but tick stays frozen', async () => {
    const ctx = fakeContext({ manifest: { capabilities: ['external-game', 'external-state-probe'] } });
    const open = ctx.open;
    ctx.open = async (...args) => {
      const session = await open(...args);
      const text = session.text.bind(session);
      const pause = session.pause.bind(session);
      const resume = session.resume.bind(session);
      let paused = false;
      session.pause = async () => {
        await pause();
        paused = true;
      };
      session.resume = async () => {
        await resume();
        paused = false;
      };
      session.text = async () => ({ ...(await text()), state: { tick: 42, paused } });
      return session;
    };
    const result = await c06Pause.run(ctx);
    expect(result).toMatchObject({ status: 'fail', detail: expect.stringContaining('inconclusive') });
  });

  it('fails when the tick advances after pause', async () => {
    const result = await c06Pause.run(fakeContext({ ignoresPause: true }));
    expect(result).toMatchObject({ status: 'fail', detail: expect.stringContaining('while paused') });
  });
});
