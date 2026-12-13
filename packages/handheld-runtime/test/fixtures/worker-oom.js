const worker = ogm.worker;

worker.start('worker-module.mjs');
worker.postMessage('oom');
try {
  worker.takeMessage();
  throw new Error('worker heap exhaustion was lost');
} catch (error) {
  if (error.name !== 'InternalError' || error.message !== 'out of memory') throw error;
}

// The same failure must still become the runtime's OOM exit if left uncaught.
worker.takeMessage();
