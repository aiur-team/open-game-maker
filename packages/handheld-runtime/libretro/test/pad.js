let expectedTick = 0;
globalThis.tick = (tick) => {
  const { buttons } = navigator.getGamepads()[0];
  const pressed = buttons.flatMap((button, index) => (button.pressed ? [index] : []));
  ogm.__test?.fill(0, 0, 2, 2, tick === 0 ? 0x36d8aa : 0xffc857);
  if (tick !== expectedTick++ || pressed.join(',') !== '0,12') {
    throw new Error('Expected tick zero on boot and reset, RetroPad B at W3C index 0 and Up at index 12');
  }
};
