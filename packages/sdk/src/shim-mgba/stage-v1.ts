import { replaceOnce } from '../shim-core/stage-patch.js';

function replaceCounted(source: string, before: string, after: string, count: number, what: string): string {
  if (source.split(before).length !== count + 1) throw new Error(`Unexpected mGBA ${what}`);
  return source.replaceAll(before, after);
}

/** Pinned mGBA glue hooks for the shared prebuilt runtime. */
export function patchMgbaV1(source: string): string {
  const fs = 'Module["FS"]=FS;';
  const hooks = [
    fs,
    'Module["addRunDependency"]=addRunDependency;Module["removeRunDependency"]=removeRunDependency;',
    'var ogmDisposed=false,ogmListeners=[];',
    'function ogmListen(target,name,callback,options){if(ogmDisposed)return;',
    'target.addEventListener(name,callback,options);',
    'ogmListeners.push(function(){target.removeEventListener(name,callback,options)})}',
    'Module["ogmPause"]=function(){_toggleMainLoop(0)};',
    'Module["ogmResetFrameTime"]=function(){MainLoop.tickStartTime=_emscripten_get_now();_toggleMainLoop(1)};',
    'Module["ogmDispose"]=function(){if(ogmDisposed)return;ogmDisposed=true;ABORT=true;',
    'MainLoop.pause();JSEvents.removeAllEventListeners();',
    'for(var stop of ogmListeners.splice(0))stop();',
    'if(typeof RPE!=="undefined"){if(RPE.observer)RPE.observer.disconnect();clearTimeout(RPE.ogmMemoryTimer);',
    'if(RPE.sentinelPromise){Promise.resolve(RPE.sentinelPromise).then(function(s){return s&&s.release()}).catch(function(){});',
    'RPE.sentinelPromise=null}}',
    'if(typeof AL!=="undefined")for(var id in AL.contexts)clearInterval(AL.contexts[id].interval);',
    'if(typeof wget!=="undefined")for(var id in wget.wgetRequests){var request=wget.wgetRequests[id];',
    'request.onload=request.onerror=request.onprogress=request.onabort=null;request.abort()}};',
  ].join('');
  let lifecycle = replaceOnce(source, fs, hooks, 'mGBA prebuilt lifecycle');
  for (const [before, after, count, label] of [
    ['window.addEventListener(', 'ogmListen(window,', 1, 'window listener'],
    [
      'addEventListener("message",MainLoop_setImmediate_messageHandler,true)',
      'ogmListen(window,"message",MainLoop_setImmediate_messageHandler,true)',
      1,
      'immediate loop listener',
    ],
    ['document.addEventListener(', 'ogmListen(document,', 12, 'document listeners'],
    ['Module.canvas.addEventListener(', 'ogmListen(Module.canvas,', 2, 'canvas listeners'],
    ['canvas.addEventListener(', 'ogmListen(canvas,', 1, 'canvas listener'],
    ['battery.addEventListener(', 'ogmListen(battery,', 2, 'battery listeners'],
    [
      'object.addEventListener(event,func,{once:true})',
      'ogmListen(object,event,func,{once:true})',
      1,
      'audio listeners',
    ],
    // The shared audio gate can reject a queued resume when the host disposes the frame.
    [
      'if(ctx.state==="suspended")ctx.resume()',
      'if(ctx.state==="suspended")ctx.resume().catch(()=>{})',
      1,
      'audio resume',
    ],
    ['then(function(battery){', 'then(function(battery){if(ogmDisposed)return;', 1, 'battery startup'],
    [
      'var _emscripten_async_wget2_data=(url,request,param,userdata,free,onload,onerror,onprogress)=>{',
      'var _emscripten_async_wget2_data=(url,request,param,userdata,free,onload,onerror,onprogress)=>{if(ogmDisposed)return -1;',
      1,
      'native request',
    ],
    [
      'async function PlatformEmscriptenDoSetWakeLock(state){',
      'async function PlatformEmscriptenDoSetWakeLock(state){if(ogmDisposed)return;',
      1,
      'wake lock',
    ],
    [
      'await new Promise(r=>setTimeout(r,0));window.resizeTo',
      'await new Promise(r=>setTimeout(r,0));if(ogmDisposed)return;window.resizeTo',
      1,
      'initial resize',
    ],
    [
      'await new Promise(r=>setTimeout(r,50));var oldWidth',
      'await new Promise(r=>setTimeout(r,50));if(ogmDisposed)return;var oldWidth',
      1,
      'resize sample',
    ],
    [
      'await new Promise(r=>setTimeout(r,50));var projX',
      'await new Promise(r=>setTimeout(r,50));if(ogmDisposed)return;var projX',
      1,
      'resize completion',
    ],
    [
      'function PlatformEmscriptenUpdateMemoryUsage(){',
      'function PlatformEmscriptenUpdateMemoryUsage(){if(ogmDisposed)return;',
      1,
      'memory callback',
    ],
    [
      'setTimeout(PlatformEmscriptenUpdateMemoryUsage,5e3)',
      'RPE.ogmMemoryTimer=setTimeout(PlatformEmscriptenUpdateMemoryUsage,5e3)',
      1,
      'memory timer',
    ],
  ] as const) {
    lifecycle = replaceCounted(lifecycle, before, after, count, label);
  }
  const keyboard = 'var keyEventHandlerFunc=e=>{';
  return replaceOnce(lifecycle, keyboard, `${keyboard}if(Module["ogmHostInput"])return;`, 'mGBA host keyboard');
}
