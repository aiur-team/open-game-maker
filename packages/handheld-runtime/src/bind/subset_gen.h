/* Generated from packages/sdk/src/mini/subset.json by scripts/gen-subset.mjs. */
#ifndef OGM_MINI_SUBSET_GEN_H
#define OGM_MINI_SUBSET_GEN_H

#define OGM_MINI_CANVAS { "width", "height", "getContext" }
#define OGM_MINI_CONTEXT { "drawImage", "fillRect", "clearRect", "fillText", "save", "restore", "fillStyle", "font", "textAlign", "textBaseline", "globalAlpha", "globalCompositeOperation", "translate", "scale", "imageSmoothingEnabled" }
#define OGM_MINI_FRAME { "requestAnimationFrame", "cancelAnimationFrame", "performance.now" }
#define OGM_MINI_BITMAP { "width", "height", "close" }
#define OGM_MINI_SDK { "loadImage", "registerBitmapFont" }
#define OGM_MINI_BLOCKED_GLOBALS { \
  "Audio", \
  "CSS", \
  "CSSStyleDeclaration", \
  "CSSStyleSheet", \
  "CanvasGradient", \
  "CanvasPattern", \
  "CanvasRenderingContext2D", \
  "Comment", \
  "DOMImplementation", \
  "DOMParser", \
  "Document", \
  "DocumentFragment", \
  "DocumentType", \
  "Element", \
  "EventSource", \
  "FontFace", \
  "HTMLCanvasElement", \
  "HTMLDivElement", \
  "Image", \
  "ImageBitmap", \
  "ImageData", \
  "Node", \
  "OffscreenCanvas", \
  "OffscreenCanvasRenderingContext2D", \
  "Option", \
  "Path2D", \
  "RTCPeerConnection", \
  "Range", \
  "SVGSVGElement", \
  "Selection", \
  "SharedWorker", \
  "StyleSheet", \
  "Text", \
  "WebAssembly", \
  "WebGL2RenderingContext", \
  "WebGLProgram", \
  "WebGLRenderingContext", \
  "WebSocket", \
  "WebTransport", \
  "Worker", \
  "XMLDocument", \
  "XMLHttpRequest", \
  "XMLSerializer", \
  "caches", \
  "createImageBitmap", \
  "getComputedStyle", \
  "indexedDB", \
  "localStorage", \
  "sessionStorage", \
}
#define OGM_MINI_BLOCKED_NAVIGATOR { "navigator.sendBeacon", "navigator.serviceWorker" }
#define OGM_MINI_MAX_IMAGE_EDGE 512
#define OGM_MINI_MAX_SAVE_DEPTH 32
#define OGM_MINI_UNAVAILABLE_PREFIX "mini subset: "
#define OGM_MINI_UNAVAILABLE_SUFFIX " is not available"

#endif
