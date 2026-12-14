import { describe, expect, it } from 'vitest';

describe('health check joystick input', () => {
  it('drags a touch-only stick and releases it after movement', async () => {
    const { dragHealthStick } = await import('../src/qa-health-check.js');
    let down = false;
    let moved = false;
    const stick = {
      async dispatchEvent(type: string, event: { pointerId: number; pointerType: string; clientX: number }) {
        expect(event.pointerId).toBe(1);
        expect(event.pointerType).toBe('touch');
        if (type === 'pointerdown') down = true;
        if (type === 'pointermove' && down && event.clientX > 60) moved = true;
        if (type === 'pointerup') down = false;
      },
    };
    await dragHealthStick(stick, { x: 0, y: 0, width: 100, height: 100 }, async () => {});
    expect(moved).toBe(true);
    expect(down).toBe(false);
  });
});
