let reads = 0;
globalThis.state = {
  get value() {
    return ++reads;
  },
};
