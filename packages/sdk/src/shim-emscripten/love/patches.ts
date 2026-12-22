import { loveMessageEvent, lovePointerMarker } from './config.js';

const idbfs =
  'if(typeof ENVIRONMENT_IS_PTHREAD==="undefined"||!ENVIRONMENT_IS_PTHREAD){Module.addRunDependency("IDBFS_sync");FS.mkdir("/home/web_user/love");FS.mount(IDBFS,{},"/home/web_user/love");FS.syncfs(true,function(err){if(err){Module["printErr"](err)}else{Module.removeRunDependency("IDBFS_sync")}});window.addEventListener("beforeunload",function(event){FS.syncfs(false,function(err){if(err){Module["printErr"](err)}})})}';

// Run only the boot layer's control handler: it returns before the game's next update.
const lifecycle = [
  'function ogmControl(value){FS.writeFile("/ogm-control",value);',
  'var loop=Browser.mainLoop;if(loop.func!=null){',
  'if(typeof loop.arg==="undefined")Module["dynCall_v"](loop.func);',
  'else Module["dynCall_vi"](loop.func,loop.arg)}}',
  'Module["ogmPause"]=function(){ogmControl("pause")};',
  'Module["ogmResetFrameTime"]=function(){ogmControl("resume")};',
  'var ogmQuit=false;Module["ogmPrepareDispose"]=function(){if(!ogmQuit){ogmQuit=true;ogmControl("quit")}};',
  'Module["ogmDispose"]=function(){Module["ogmPrepareDispose"]();Browser.mainLoop.pause();JSEvents.removeAllEventListeners()};',
].join('');

/** Exact patches for Davidobot/love.js at loveRuntimeRevision. */
export const lovePatches = [
  { anchor: idbfs, replacement: '', what: 'LÖVE browser persistence' },
  {
    anchor: 'function _emscripten_run_script(ptr){eval(UTF8ToString(ptr))}',
    replacement: 'function _emscripten_run_script(ptr){}',
    what: 'LÖVE dynamic script execution',
  },
  {
    anchor: 'alert(UTF8ToString($0)+"\\n\\n"+UTF8ToString($1))',
    replacement: 'void 0',
    what: 'LÖVE version alert',
  },
  {
    anchor: 'var ENV={};',
    replacement: 'var ENV={SDL_EMSCRIPTEN_KEYBOARD_ELEMENT:Module["ogmKeyboardElement"]};',
    what: 'LÖVE private keyboard target',
  },
  {
    anchor: 'fullscreenEnabled:function(){return document.fullscreenEnabled||document.webkitFullscreenEnabled}',
    replacement: 'fullscreenEnabled:function(){return false}',
    what: 'LÖVE host-owned fullscreen',
  },
  {
    anchor: 'function findEventTarget(target){target=maybeCStringToJsString(target);',
    replacement:
      'function findEventTarget(target){target=maybeCStringToJsString(target);if(target==="#canvas")return Module["canvas"];if(target===Module["ogmKeyboardElement"])return Module["ogmKeyboardTarget"];',
    what: 'LÖVE configured canvas and keyboard targets',
  },
  {
    anchor: 'var mouseEventHandlerFunc=function(ev){var e=ev||event;',
    replacement: `var mouseEventHandlerFunc=function(ev){var e=ev||event;if(Module["canvas"].hasAttribute("${lovePointerMarker}")&&e.isTrusted)return;`,
    what: 'LÖVE host-owned mouse',
  },
  {
    anchor: 'var touchEventHandlerFunc=function(e){var touches={};',
    replacement: `var touchEventHandlerFunc=function(e){if(Module["canvas"].hasAttribute("${lovePointerMarker}")&&e.isTrusted)return;var touches={};`,
    what: 'LÖVE host-owned touch',
  },
  {
    anchor: 'Module["getMemory"]=getMemory;',
    replacement: `Module["FS"]=FS;${lifecycle}Module["getMemory"]=getMemory;`,
    what: 'LÖVE filesystem and lifecycle',
  },
  {
    anchor: 'window.open(UTF8ToString($0));return 0',
    replacement: `window.dispatchEvent(new CustomEvent("${loveMessageEvent}",{detail:UTF8ToString($0)}));return 0`,
    what: 'LÖVE host messages',
  },
];
