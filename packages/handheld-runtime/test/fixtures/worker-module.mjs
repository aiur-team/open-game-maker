const versions = [];

self.onmessage = async ({ data }) => {
  if (data === 'busy') {
    postMessage('working');
    const started = performance.now();
    let checksum = 0;
    do {
      for (let i = 0; i < 1024; i++) checksum = Math.imul(checksum ^ i, 16777619);
    } while (performance.now() - started < 300);
    postMessage({ checksum });
  } else if (typeof data === 'number') {
    versions.push(data);
    postMessage({ versions });
  } else if (data === 'fail') {
    throw new Error('worker fixture failure');
  } else if (data === 'detached-fail') {
    void Promise.resolve().then(() => {
      throw new Error('detached worker rejection');
    });
  } else {
    await Promise.resolve();
    postMessage('superseded');
    const copy = structuredClone(data);
    postMessage({ copy, now: Date.now(), random: Math.random() });
  }
};

postMessage('ready');
