const versions = [];

async function handleMessage({ data }) {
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
  } else if (data === 'oom') {
    postMessage(new ArrayBuffer(8 * 1024 * 1024));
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
}

self.onmessage = (event) => {
  if (event.data !== 'thenable') return handleMessage(event);
  return {
    then(resolve) {
      postMessage('thenable resolved');
      resolve();
    },
  };
};

postMessage('ready');
