function tick(t) {
  const events = ogm.input.drain();
  if (!(events instanceof Int32Array) || ogm.input.drain().length !== 0 || ogm.input.device() !== null) {
    throw new Error('invalid raw input drain');
  }
  const expected = t === 30 ? '57,1' : t === 34 ? '57,0' : '';
  if (String(events) !== expected) throw new Error('incorrect events at ' + t);
  if (events.length) ogm.input.setPadMask(events[1]);
  const pressed = navigator.getGamepads()[0].buttons[0].pressed;
  const locked = ogm.sys.env('OGM_TEST_PAD_LOCK') === '1';
  if (pressed !== (!locked && t >= 30 && t < 34)) throw new Error('incorrect pad state at ' + t);
}
