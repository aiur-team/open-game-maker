const worker = ogm.worker;
worker.start('worker-module.mjs');
let sawWorking = false;

function tick() {
  const data = worker.takeMessage()?.data;
  if (data === 'ready') {
    globalThis.workerBusy = true;
    worker.postMessage('busy');
  }
  if (data === 'working') {
    sawWorking = true;
    worker.postMessage(1);
    worker.postMessage(2);
    worker.postMessage(3);
  }
  if (data?.versions) {
    if (!sawWorking || data.versions.length !== 1 || data.versions[0] !== 3) {
      throw new Error('worker did not coalesce messages while busy');
    }
    ogm.exit(0);
  }
}
