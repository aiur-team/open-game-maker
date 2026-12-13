/* global self, fetch, WebAssembly, setInterval */

self.onmessage = async ({ data: { wasmUrl, memory } }) => {
  try {
    const { instance } = await WebAssembly.instantiateStreaming(
      fetch(wasmUrl, { credentials: 'omit' }),
      memory ? { env: { memory } } : undefined,
    );
    self.postMessage({ answer: instance.exports.answer() });
    let tick = 0;
    setInterval(() => self.postMessage({ tick: ++tick }), 100);
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
