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
  // Before the game's first frame the file waits for it. A control left behind then could hide a pause.
  'Module["ogmSetVolumes"]=function(music,effects){FS.writeFile("/ogm-volumes",music+" "+effects);',
  'if(Browser.mainLoop.func!=null)ogmControl("volumes")};',
  'var ogmQuit=false;Module["ogmPrepareDispose"]=function(){if(!ogmQuit){ogmQuit=true;ogmControl("quit")}};',
  'Module["ogmDispose"]=function(){Module["ogmPrepareDispose"]();Browser.mainLoop.pause();JSEvents.removeAllEventListeners()};',
  // A control still waiting, such as a pause, is left alone.
  'function ogmTurn(value){if(ogmQuit||Browser.mainLoop.func==null||FS.analyzePath("/ogm-control").exists)return false;',
  'ogmControl(value);return true}',
  // A message the game has not read yet keeps its line. The game reads at once, also in a hidden tab. A paused game draws
  // in the next two animation frames: Safari's engine shows each picture only once another follows (#4431).
  'var ogmFrames=0;function ogmDraw(){ogmTurn("redraw");if(--ogmFrames>0)requestAnimationFrame(ogmDraw)}',
  'Module["ogmSend"]=function(name,text){var path="/ogm-"+name;',
  'if(FS.analyzePath(path).exists)text=FS.readFile(path,{encoding:"utf8"})+"\\n"+text;',
  'FS.writeFile(path,text);',
  'if(ogmTurn("bridge")){if(ogmFrames<1)requestAnimationFrame(ogmDraw);ogmFrames=2}};',
].join('');

// Cache only GL_FRAMEBUFFER_COMPLETE (36053) per known attachment format combination; ask GLctx whenever anything is unknown.
const fboCache = [
  'function ogmFbo(){var m=GL._ogmFbo||(GL._ogmFbo=new WeakMap()),s=m.get(GLctx);',
  'if(!s){s={u:33984,f:0,tb:Object.create(null),rb:Object.create(null),tf:Object.create(null),rf:Object.create(null),fb:Object.create(null),ok:Object.create(null)};m.set(GLctx,s)}',
  'return s}',
  'function _emscripten_glCheckFramebufferStatus(x0){',
  'if(x0===36160){var s=ogmFbo(),f=s.f&&s.fb[s.f];',
  'if(f){var atts=Object.keys(f);',
  'if(atts.length){atts.sort();var parts=[],w=0,h=0,known=true;',
  'for(var i=0;i<atts.length;i++){var att=atts[i],a=f[att];',
  'var info=a.t==="T"?s.tf[a.id]:a.t==="R"?s.rf[a.id]:null;',
  'if(!info||(w&&(info.w!==w||info.h!==h))){known=false;break}',
  'w=info.w;h=info.h;parts.push(att+"="+info.k)}',
  'if(known){var key=parts.join("|");',
  'if(s.ok[key]&&!(GLctx.isContextLost&&GLctx.isContextLost()))return 36053;',
  'var status=GLctx["checkFramebufferStatus"](x0);if(status===36053)s.ok[key]=1;return status}}}}',
  'return GLctx["checkFramebufferStatus"](x0)}',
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
  {
    anchor: 'function _emscripten_glGetError(){var error=GLctx.getError()||GL.lastError;GL.lastError=0;return error}',
    replacement: 'function _emscripten_glGetError(){var error=GL.lastError||0;GL.lastError=0;return error}',
    what: 'LÖVE WebGL error poll',
  },
  {
    anchor: 'function _emscripten_glCheckFramebufferStatus(x0){return GLctx["checkFramebufferStatus"](x0)}',
    replacement: fboCache,
    what: 'LÖVE WebGL framebuffer status cache',
  },
  {
    anchor: 'function _emscripten_glActiveTexture(x0){GLctx["activeTexture"](x0)}',
    replacement: 'function _emscripten_glActiveTexture(x0){GLctx["activeTexture"](x0);ogmFbo().u=x0}',
    what: 'LÖVE WebGL active texture tracking',
  },
  {
    anchor:
      'function _emscripten_glBindFramebuffer(target,framebuffer){GLctx.bindFramebuffer(target,GL.framebuffers[framebuffer])}',
    replacement:
      'function _emscripten_glBindFramebuffer(target,framebuffer){GLctx.bindFramebuffer(target,GL.framebuffers[framebuffer]);if(target===36160)ogmFbo().f=GL.framebuffers[framebuffer]?framebuffer|0:0}',
    what: 'LÖVE WebGL framebuffer bind tracking',
  },
  {
    anchor:
      'function _emscripten_glBindRenderbuffer(target,renderbuffer){GLctx.bindRenderbuffer(target,GL.renderbuffers[renderbuffer])}',
    replacement:
      'function _emscripten_glBindRenderbuffer(target,renderbuffer){GLctx.bindRenderbuffer(target,GL.renderbuffers[renderbuffer]);ogmFbo().rb[target]=GL.renderbuffers[renderbuffer]?renderbuffer|0:0}',
    what: 'LÖVE WebGL renderbuffer bind tracking',
  },
  {
    anchor: 'function _emscripten_glBindTexture(target,texture){GLctx.bindTexture(target,GL.textures[texture])}',
    replacement:
      'function _emscripten_glBindTexture(target,texture){GLctx.bindTexture(target,GL.textures[texture]);var s=ogmFbo();s.tb[s.u+":"+target]=GL.textures[texture]?texture|0:0}',
    what: 'LÖVE WebGL texture bind tracking',
  },
  {
    anchor:
      'function _emscripten_glTexImage2D(target,level,internalFormat,width,height,border,format,type,pixels){GLctx.texImage2D(target,level,internalFormat,width,height,border,format,type,pixels?emscriptenWebGLGetTexPixelData(type,format,width,height,pixels,internalFormat):null)}',
    replacement:
      'function _emscripten_glTexImage2D(target,level,internalFormat,width,height,border,format,type,pixels){GLctx.texImage2D(target,level,internalFormat,width,height,border,format,type,pixels?emscriptenWebGLGetTexPixelData(type,format,width,height,pixels,internalFormat):null);if(level===0){var s=ogmFbo(),bt=target>=34069&&target<=34074?34067:target,id=s.tb[s.u+":"+bt];if(id&&GL.textures[id]){if(target===3553&&width>0&&height>0&&border===0)s.tf[id]={k:"T:"+internalFormat+","+format+","+type,w:width,h:height};else delete s.tf[id]}}}',
    what: 'LÖVE WebGL texture format tracking',
  },
  {
    anchor:
      'function _emscripten_glCompressedTexImage2D(target,level,internalFormat,width,height,border,imageSize,data){GLctx["compressedTexImage2D"](target,level,internalFormat,width,height,border,data?HEAPU8.subarray(data,data+imageSize):null)}',
    replacement:
      'function _emscripten_glCompressedTexImage2D(target,level,internalFormat,width,height,border,imageSize,data){GLctx["compressedTexImage2D"](target,level,internalFormat,width,height,border,data?HEAPU8.subarray(data,data+imageSize):null);if(level===0){var s=ogmFbo(),bt=target>=34069&&target<=34074?34067:target,id=s.tb[s.u+":"+bt];if(id)delete s.tf[id]}}',
    what: 'LÖVE WebGL compressed texture format invalidation',
  },
  {
    anchor:
      'function _emscripten_glCopyTexImage2D(x0,x1,x2,x3,x4,x5,x6,x7){GLctx["copyTexImage2D"](x0,x1,x2,x3,x4,x5,x6,x7)}',
    replacement:
      'function _emscripten_glCopyTexImage2D(x0,x1,x2,x3,x4,x5,x6,x7){GLctx["copyTexImage2D"](x0,x1,x2,x3,x4,x5,x6,x7);if(x1===0){var s=ogmFbo(),bt=x0>=34069&&x0<=34074?34067:x0,id=s.tb[s.u+":"+bt];if(id)delete s.tf[id]}}',
    what: 'LÖVE WebGL copy texture format invalidation',
  },
  {
    anchor: 'function _emscripten_glRenderbufferStorage(x0,x1,x2,x3){GLctx["renderbufferStorage"](x0,x1,x2,x3)}',
    replacement:
      'function _emscripten_glRenderbufferStorage(x0,x1,x2,x3){GLctx["renderbufferStorage"](x0,x1,x2,x3);var s=ogmFbo(),id=s.rb[x0];if(id&&GL.renderbuffers[id]){if(x0===36161&&x2>0&&x3>0)s.rf[id]={k:"R:"+x1,w:x2,h:x3};else delete s.rf[id]}}',
    what: 'LÖVE WebGL renderbuffer format tracking',
  },
  {
    anchor:
      'function _emscripten_glFramebufferTexture2D(target,attachment,textarget,texture,level){GLctx.framebufferTexture2D(target,attachment,textarget,GL.textures[texture],level)}',
    replacement:
      'function _emscripten_glFramebufferTexture2D(target,attachment,textarget,texture,level){GLctx.framebufferTexture2D(target,attachment,textarget,GL.textures[texture],level);var s=ogmFbo();if(target===36160&&s.f){var f=s.fb[s.f]||(s.fb[s.f]=Object.create(null));if(!texture)delete f[attachment];else if(textarget===3553&&level===0&&GL.textures[texture])f[attachment]={t:"T",id:texture|0};else f[attachment]={t:"?"}}}',
    what: 'LÖVE WebGL framebuffer texture attachment tracking',
  },
  {
    anchor:
      'function _emscripten_glFramebufferRenderbuffer(target,attachment,renderbuffertarget,renderbuffer){GLctx.framebufferRenderbuffer(target,attachment,renderbuffertarget,GL.renderbuffers[renderbuffer])}',
    replacement:
      'function _emscripten_glFramebufferRenderbuffer(target,attachment,renderbuffertarget,renderbuffer){GLctx.framebufferRenderbuffer(target,attachment,renderbuffertarget,GL.renderbuffers[renderbuffer]);var s=ogmFbo();if(target===36160&&s.f){var f=s.fb[s.f]||(s.fb[s.f]=Object.create(null));if(!renderbuffer)delete f[attachment];else if(renderbuffertarget===36161&&GL.renderbuffers[renderbuffer])f[attachment]={t:"R",id:renderbuffer|0};else f[attachment]={t:"?"}}}',
    what: 'LÖVE WebGL framebuffer renderbuffer attachment tracking',
  },
  {
    anchor:
      'function _emscripten_glDeleteTextures(n,textures){for(var i=0;i<n;i++){var id=HEAP32[textures+i*4>>2];var texture=GL.textures[id];if(!texture)continue;GLctx.deleteTexture(texture);texture.name=0;GL.textures[id]=null}}',
    replacement:
      'function _emscripten_glDeleteTextures(n,textures){for(var i=0;i<n;i++){var id=HEAP32[textures+i*4>>2];var texture=GL.textures[id];if(!texture)continue;GLctx.deleteTexture(texture);texture.name=0;GL.textures[id]=null;delete ogmFbo().tf[id]}}',
    what: 'LÖVE WebGL texture delete tracking',
  },
  {
    anchor:
      'function _emscripten_glDeleteRenderbuffers(n,renderbuffers){for(var i=0;i<n;i++){var id=HEAP32[renderbuffers+i*4>>2];var renderbuffer=GL.renderbuffers[id];if(!renderbuffer)continue;GLctx.deleteRenderbuffer(renderbuffer);renderbuffer.name=0;GL.renderbuffers[id]=null}}',
    replacement:
      'function _emscripten_glDeleteRenderbuffers(n,renderbuffers){for(var i=0;i<n;i++){var id=HEAP32[renderbuffers+i*4>>2];var renderbuffer=GL.renderbuffers[id];if(!renderbuffer)continue;GLctx.deleteRenderbuffer(renderbuffer);renderbuffer.name=0;GL.renderbuffers[id]=null;delete ogmFbo().rf[id]}}',
    what: 'LÖVE WebGL renderbuffer delete tracking',
  },
  {
    anchor:
      'function _emscripten_glDeleteFramebuffers(n,framebuffers){for(var i=0;i<n;++i){var id=HEAP32[framebuffers+i*4>>2];var framebuffer=GL.framebuffers[id];if(!framebuffer)continue;GLctx.deleteFramebuffer(framebuffer);framebuffer.name=0;GL.framebuffers[id]=null}}',
    replacement:
      'function _emscripten_glDeleteFramebuffers(n,framebuffers){for(var i=0;i<n;++i){var id=HEAP32[framebuffers+i*4>>2];var framebuffer=GL.framebuffers[id];if(!framebuffer)continue;GLctx.deleteFramebuffer(framebuffer);framebuffer.name=0;GL.framebuffers[id]=null;var s=ogmFbo();if(s.f===id)s.f=0;delete s.fb[id]}}',
    what: 'LÖVE WebGL framebuffer delete tracking',
  },
];
