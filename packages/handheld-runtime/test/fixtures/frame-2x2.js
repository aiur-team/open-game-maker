ogm.__test.clear(0x102030);
ogm.__test.fill(-2, -2, 3, 3, 0xff0000);
ogm.__test.fill(1, 0, 2, 1, 0x00ff00);
ogm.__test.fill(1, 1, 1, 2, 0x0000ff);
globalThis.state = { w: ogm.logical.w, h: ogm.logical.h };
