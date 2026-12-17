import { afterEach, expect, it, vi } from 'vitest';

import { patchMgbaV1 } from './stage-v1.js';

afterEach(() => vi.useRealTimers());

function syntheticGlue(): string {
  return [
    'var Module={canvas:canvas},ABORT=false;',
    'Module["FS"]=FS;',
    'var keyEventHandlerFunc=e=>{listener()};Module.testKey=keyEventHandlerFunc;',
    'window.addEventListener("ogm-test",listener);',
    'var MainLoop_setImmediate_messageHandler=listener;',
    'addEventListener("message",MainLoop_setImmediate_messageHandler,true);',
    'document.addEventListener("ogm-test",listener);'.repeat(12),
    'Module.canvas.addEventListener("ogm-test",listener);'.repeat(2),
    'canvas.addEventListener("ogm-test",listener);',
    'var listenOnce=(object,event,func)=>object.addEventListener(event,func,{once:true});',
    'listenOnce(document,"ogm-once",listener);',
    'Module.testAudio=ctx=>listenOnce(document,"ogm-audio",()=>{if(ctx.state==="suspended")ctx.resume()});',
    'Promise.resolve(battery).then(function(battery){',
    'battery.addEventListener("ogm-test",listener);'.repeat(2),
    '});',
    'function PlatformEmscriptenUpdateMemoryUsage(){setTimeout(PlatformEmscriptenUpdateMemoryUsage,5e3)}',
    'async function PlatformEmscriptenDoSetWakeLock(state){}',
    'var wget={wgetRequests:{1:pendingRequest}};',
    'var _emscripten_async_wget2_data=(url,request,param,userdata,free,onload,onerror,onprogress)=>{return 0};',
    'async function resize(){await new Promise(r=>setTimeout(r,0));window.resizeTo();',
    'await new Promise(r=>setTimeout(r,50));var oldWidth=0;',
    'await new Promise(r=>setTimeout(r,50));var projX=0}',
    'PlatformEmscriptenUpdateMemoryUsage();',
    'return Module;',
  ].join('');
}

it('requires the pinned core anchors and adds host input and lifecycle hooks', () => {
  const source = syntheticGlue();
  const patched = patchMgbaV1(source);
  expect(patched).toContain('Module["ogmResetFrameTime"]');
  expect(patched).toContain('Module["ogmDispose"]');
  expect(patched).toContain('Module["addRunDependency"]=addRunDependency');
  expect(patched).toContain('Module["removeRunDependency"]=removeRunDependency');
  expect(patched).toContain('if(Module["ogmHostInput"])return;');
  expect(() => patchMgbaV1(source.replace('Module["FS"]=FS;', ''))).toThrow(/lifecycle/i);
  expect(() => patchMgbaV1(source.replace('var keyEventHandlerFunc=e=>{', ''))).toThrow(/keyboard/i);
  expect(() => patchMgbaV1(`${source}Module["FS"]=FS;`)).toThrow(/lifecycle/i);
  expect(() => patchMgbaV1(source.replace('document.addEventListener(', 'document.other('))).toThrow(/document/i);
  expect(() => patchMgbaV1(source.replace('ctx.resume()', 'ctx.other()'))).toThrow(/audio resume/i);
});

it('removes native listeners and timers on disposal, including a late battery response', async () => {
  vi.useFakeTimers();
  const interval = setInterval(() => undefined, 25);
  const windowTarget = new EventTarget();
  const documentTarget = new EventTarget();
  const canvas = new EventTarget();
  const battery = new EventTarget();
  const listener = vi.fn();
  const request = { abort: vi.fn(), onload: vi.fn(), onerror: vi.fn(), onprogress: vi.fn(), onabort: vi.fn() };
  const observer = { disconnect: vi.fn() };
  const release = vi.fn();
  let finishWake!: (value: { release: typeof release }) => void;
  const sentinelPromise = new Promise<{ release: typeof release }>((resolve) => (finishWake = resolve));
  const pause = vi.fn();
  const removeEvents = vi.fn();
  const factory = new Function(
    'window',
    'document',
    'canvas',
    'battery',
    'listener',
    'FS',
    'MainLoop',
    'JSEvents',
    'RPE',
    'AL',
    'addRunDependency',
    'removeRunDependency',
    '_toggleMainLoop',
    '_emscripten_get_now',
    'pendingRequest',
    patchMgbaV1(syntheticGlue()),
  );
  const module = factory(
    windowTarget,
    documentTarget,
    canvas,
    battery,
    listener,
    {},
    { pause },
    { removeAllEventListeners: removeEvents },
    { observer, sentinelPromise },
    { contexts: { 1: { interval } } },
    () => {},
    () => {},
    () => {},
    () => 0,
    request,
  ) as {
    ogmDispose(): void;
    ogmHostInput: boolean;
    testKey(event: object): void;
    testAudio(context: { state: 'suspended'; resume(): Promise<void> }): void;
  };
  module.ogmHostInput = true;
  module.testKey({ isTrusted: true });
  expect(listener).not.toHaveBeenCalled();
  let rejectResume!: (error: Error) => void;
  const pendingResume = new Promise<void>((_resolve, reject) => (rejectResume = reject));
  // The fixture handles the rejection separately so a missing glue handler fails the assertion directly.
  void pendingResume.catch(() => {});
  const handleResumeFailure = vi.spyOn(pendingResume, 'catch');
  module.testAudio({ state: 'suspended', resume: () => pendingResume });
  documentTarget.dispatchEvent(new Event('ogm-audio'));
  expect(handleResumeFailure).toHaveBeenCalledOnce();
  module.ogmDispose();
  rejectResume(new Error('Audio context closed'));
  finishWake({ release });
  await Promise.resolve();
  for (const target of [windowTarget, documentTarget, canvas, battery]) target.dispatchEvent(new Event('ogm-test'));
  windowTarget.dispatchEvent(new Event('message'));
  documentTarget.dispatchEvent(new Event('ogm-once'));
  expect(listener).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
  expect(pause).toHaveBeenCalledOnce();
  expect(removeEvents).toHaveBeenCalledOnce();
  expect(observer.disconnect).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledOnce();
  expect(request.abort).toHaveBeenCalledOnce();
  expect(request.onload).toBeNull();
});
