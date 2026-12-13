(native) => {
  class AudioBudgetError extends RangeError {
    name = 'AudioBudgetError';
  }

  const checkBudget = (message) => {
    if (message !== undefined) throw new AudioBudgetError(message);
  };
  const busNames = ['amb', 'sfx', 'voice', 'music'];
  const gainNames = ['master', 'sound', ...busNames];
  const indexOf = (names, name) => {
    const index = names.indexOf(name);
    if (index === -1) throw new TypeError(`ogm audio: unknown gain or bus '${name}'`);
    return index;
  };

  return {
    get hz() {
      return native.hz;
    },
    get currentTime() {
      return native.currentTime();
    },
    async load(id, path) {
      checkBudget(native.load(id, path));
    },
    loadPcm(id, pcm, hz) {
      checkBudget(native.loadPcm(id, pcm, hz));
    },
    play(id, { vol = 1, rate = 1, pan = 0, bus = 'sfx', at = 0 } = {}) {
      return native.play(id, vol, rate, pan, indexOf(busNames, bus), at);
    },
    stop: native.stop,
    stopAll: native.stopAll,
    music(path, { vol = 1, fade = 1.2, loop, skipIntro = false } = {}) {
      native.music(path, vol, fade, loop?.[0], loop?.[1], skipIntro);
    },
    setGain(target, gain) {
      native.setGain(indexOf(gainNames, target), gain);
    },
    duck(amount, timeConstant = 0.08) {
      native.duck(amount, timeConstant);
    },
    stats: native.stats,
  };
};
