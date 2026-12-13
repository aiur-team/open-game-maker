globalThis.state = [];
const worker = ogm.worker;

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function start() {
  worker.start('worker-module.mjs');
  check(worker.takeMessage()?.data === 'ready', 'module did not run inline');
}

worker.start('missing-worker.mjs');
worker.postMessage({ initial: true });
try {
  worker.takeMessage();
  check(false, 'missing module did not fail');
} catch (error) {
  check(error instanceof Error && error.message.includes('missing-worker.mjs'), 'missing module error was lost');
}
worker.terminate();
start();
worker.postMessage('thenable');
check(worker.takeMessage()?.data === 'thenable resolved', 'worker did not await the handler thenable');

function tick(t) {
  if (t === 3 || t === 5) {
    const failureMessage = t === 3 ? 'worker fixture failure' : 'detached worker rejection';
    worker.postMessage(t === 3 ? 'fail' : 'detached-fail');
    worker.postMessage({ tick: t });
    let failure;
    try {
      worker.takeMessage();
    } catch (error) {
      failure = error;
    }
    check(failure instanceof Error && failure.message.includes(failureMessage), 'worker rejection was lost');
    worker.terminate();
    check(worker.takeMessage() === undefined, 'terminated worker retained a message');
    start();
  }

  const input = { tick: t, sizes: new Uint16Array([42]) };
  input.self = input;
  worker.postMessage(input);
  input.sizes[0] = 0;
  const { copy, now, random } = worker.takeMessage().data;
  check(copy.self === copy && copy.tick === t && copy.sizes[0] === 42, 'worker graph was lost or shared');
  check(worker.takeMessage() === undefined, 'superseded response was still queued');
  check(Date.now() === now, 'worker did not receive virtual time');
  state.push({ now, random, tick: copy.tick });
}
