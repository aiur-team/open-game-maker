#include "gfx.h"
#include "image.h"
#include "runtime.h"

static JSValue set_fps(JSContext *ctx, JSValueConst self, int argc,
                       JSValueConst *argv) {
  (void)self;
  double fps;
  if (!argc || !JS_IsNumber(argv[0]))
    return JS_ThrowTypeError(ctx, "Player target FPS must be a number");
  if (JS_ToFloat64(ctx, &fps, argv[0]) < 0)
    return JS_EXCEPTION;
  if (!(fps >= 0 && fps <= 60) || fps != (uint32_t)fps)
    return JS_ThrowRangeError(ctx, "Player target FPS must be an integer from 0 to 60");
  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  rt->target_fps = (uint32_t)fps;
  return JS_UNDEFINED;
}

static JSValue work_units(JSContext *ctx, JSValueConst self, int argc,
                          JSValueConst *argv) {
  (void)self;
  (void)argc;
  (void)argv;
  return JS_NewFloat64(ctx, (double)ogm_rt_work_units(JS_GetContextOpaque(ctx)));
}

static JSValue peak_heap(JSContext *ctx, JSValueConst self, int argc,
                         JSValueConst *argv) {
  (void)self;
  (void)argc;
  (void)argv;
  return JS_NewFloat64(ctx, (double)ogm_rt_peak_heap_bytes(JS_GetContextOpaque(ctx)));
}

static int rectangle(JSContext *ctx, JSValueConst entry, int32_t *geometry,
                     uint32_t *rgba) {
  static const char *fields[] = {"x", "y", "w", "h"};
  for (size_t i = 0; i < sizeof(fields) / sizeof(*fields); i++) {
    JSValue value = JS_GetPropertyStr(ctx, entry, fields[i]);
    int status = JS_ToInt32(ctx, &geometry[i], value);
    JS_FreeValue(ctx, value);
    if (status < 0)
      return -1;
  }
  JSValue value = JS_GetPropertyStr(ctx, entry, "rgba");
  int status = JS_ToUint32(ctx, rgba, value);
  JS_FreeValue(ctx, value);
  return status;
}

static JSValue paint_overlay(JSContext *ctx, JSValueConst self, int argc,
                             JSValueConst *argv) {
  (void)self;
  if (!argc || !JS_IsArray(argv[0]))
    return JS_ThrowTypeError(ctx, "Player overlay requires rectangle commands");
  JSValue length = JS_GetPropertyStr(ctx, argv[0], "length");
  uint32_t count;
  int status = JS_ToUint32(ctx, &count, length);
  JS_FreeValue(ctx, length);
  if (status < 0)
    return JS_EXCEPTION;
  if (count > 4096)
    return JS_ThrowRangeError(ctx, "Player overlay command limit exceeded");

  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  ogm_fb_t *layer = &rt->player_overlay;
  if (!layer->px && !count)
    return JS_UNDEFINED;
  if (!layer->px && ogm_fb_init(layer, rt->fb.w, rt->fb.h))
    return JS_ThrowOutOfMemory(ctx);
  ogm_gfx_clear(layer, 0, 0, layer->w, layer->h);
  for (uint32_t i = 0; i < count; i++) {
    JSValue entry = JS_GetPropertyUint32(ctx, argv[0], i);
    if (JS_IsException(entry))
      return JS_EXCEPTION;
    int32_t geometry[4];
    uint32_t rgba;
    status = rectangle(ctx, entry, geometry, &rgba);
    JS_FreeValue(ctx, entry);
    if (status < 0)
      return JS_EXCEPTION;
    ogm_gfx_layer_fill(layer, geometry[0], geometry[1], geometry[2], geometry[3],
                       ogm_gfx_premultiply(rgba));
  }
  return JS_UNDEFINED;
}

static JSValue host_listener(JSContext *ctx, JSValueConst self, int argc,
                             JSValueConst *argv, int rejection) {
  (void)self;
  if (!argc || !JS_IsFunction(ctx, argv[0]))
    return JS_ThrowTypeError(ctx, "Player handler must be a function");
  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  JSValue *target = rejection ? &rt->on_player_rejection : &rt->before_player_exit;
  JS_FreeValue(ctx, *target);
  *target = JS_DupValue(ctx, argv[0]);
  return JS_UNDEFINED;
}

int ogm_install_player(JSContext *ctx, JSValueConst api) {
  static const JSCFunctionListEntry methods[] = {
      JS_CFUNC_DEF("setTargetFps", 1, set_fps),
      JS_CFUNC_DEF("workUnits", 0, work_units),
      JS_CFUNC_DEF("peakHeapBytes", 0, peak_heap),
      JS_CFUNC_DEF("paintOverlay", 1, paint_overlay),
      JS_CFUNC_DEF("decodePlayerImage", 2, ogm_decode_player_image),
  };
  static const JSCFunctionListEntry hooks[] = {
      JS_CFUNC_MAGIC_DEF("onUnhandledRejection", 1, host_listener, 1),
      JS_CFUNC_MAGIC_DEF("onBeforeExit", 1, host_listener, 0),
  };
  JSValue core = JS_NewObject(ctx);
  if (JS_IsException(core))
    return -1;
  if (JS_SetPropertyFunctionList(ctx, core, methods, sizeof(methods) / sizeof(*methods)) < 0) {
    JS_FreeValue(ctx, core);
    return -1;
  }
  if (ogm_set_js_prop(ctx, api, "core", core) < 0)
    return -1;
  return JS_SetPropertyFunctionList(ctx, api, hooks, sizeof(hooks) / sizeof(*hooks));
}

int ogm_player_finish(ogm_rt_t *rt) {
  JSContext *ctx = rt->ctx;
  JSValue finalizer = rt->before_player_exit;
  rt->before_player_exit = JS_UNDEFINED;
  if (JS_IsUndefined(finalizer))
    return OGM_OK;
  JSValue result = JS_Call(ctx, finalizer, JS_UNDEFINED, 0, NULL);
  JS_FreeValue(ctx, finalizer);
  if (JS_IsException(result))
    return ogm_report_exception(rt);
  JS_FreeValue(ctx, result);
  return OGM_OK;
}
