const seen = [];
globalThis.onmessage = function ({ data }) {
  if (this !== globalThis) throw new Error('worker handler received the wrong receiver');
  if (data === undefined) {
    postMessage(undefined);
    return;
  }
  seen.push(data.id);
  if (data.id === 1) {
    Atomics.store(globalThis.testGate, 0, 1);
    Atomics.wait(globalThis.testGate, 0, 1);
    return;
  }
  if (data.id === -1) throw new Error('worker fixture failed');
  if (data.id === -2) return Promise.reject(new Error('worker fixture rejected'));
  if (data.id === -3) {
    const gate = globalThis.testGate;
    Atomics.store(gate, 0, 1);
    return Promise.resolve(Atomics.waitAsync(gate, 0, 1).value).then(() => {
      throw new Error('pending worker fixture rejected');
    });
  }
  if (data.id === 9) {
    Atomics.store(globalThis.testGate, 1, 1);
    Atomics.store(globalThis.testGate, 0, 2);
    Atomics.notify(globalThis.testGate, 0);
  }
  postMessage('superseded result');
  postMessage({ seen, data });
};
