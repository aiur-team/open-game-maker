#define _POSIX_C_SOURCE 200809L

#include <time.h>

#include "runtime.h"
#include "device.h"
#include "fs.h"

double ogm_monotonic_ms(void) {
  struct timespec now;
  if (clock_gettime(CLOCK_MONOTONIC, &now) < 0)
    return 0;
  return now.tv_sec * 1000.0 + now.tv_nsec / 1000000.0;
}

static JSValue pad_mask(JSContext *ctx, JSValueConst this_val, int argc,
                        JSValueConst *argv) {
  (void)this_val;
  (void)argc;
  (void)argv;
  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  return JS_NewUint32(ctx, rt->pad);
}

static JSValue time_now(JSContext *ctx, JSValueConst this_val, int argc,
                        JSValueConst *argv) {
  (void)this_val;
  (void)argc;
  (void)argv;
  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  double now =
      rt->real_time ? ogm_monotonic_ms() - rt->wall_origin_ms : rt->now_ms;
  return JS_NewFloat64(ctx, now);
}

static JSValue tick_number(JSContext *ctx, JSValueConst this_val) {
  (void)this_val;
  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  return JS_NewUint32(ctx, rt->tick);
}

static JSValue console_log(JSContext *ctx, JSValueConst this_val, int argc,
                           JSValueConst *argv) {
  (void)this_val;
  if (argc < 2)
    return JS_ThrowTypeError(ctx, "ogmrt: log requires a level and message");
  const char *level = JS_ToCString(ctx, argv[0]);
  if (!level)
    return JS_EXCEPTION;
  size_t length;
  const char *message = JS_ToCStringLen(ctx, &length, argv[1]);
  if (!message) {
    JS_FreeCString(ctx, level);
    return JS_EXCEPTION;
  }
  fprintf(stderr, "[js:%s] ", level);
  fwrite(message, 1, length, stderr);
  fputc('\n', stderr);
  JS_FreeCString(ctx, message);
  JS_FreeCString(ctx, level);
  return JS_UNDEFINED;
}

static JSValue request_exit(JSContext *ctx, JSValueConst this_val, int argc,
                            JSValueConst *argv) {
  (void)this_val;
  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  uint32_t code = 0;
  if (argc && JS_ToUint32(ctx, &code, argv[0]) < 0)
    return JS_EXCEPTION;
  rt->exit_requested = true;
  rt->exit_code = (int)(code & 255u);
  return JS_UNDEFINED;
}

static JSValue test_fill(JSContext *ctx, JSValueConst this_val, int argc,
                         JSValueConst *argv) {
  (void)this_val;
  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  int32_t x, y, w, h;
  uint32_t rgb;
  if (argc < 5)
    return JS_ThrowTypeError(ctx, "ogmrt: fill requires x, y, w, h, and rgb");
  if (JS_ToInt32(ctx, &x, argv[0]) < 0 || JS_ToInt32(ctx, &y, argv[1]) < 0 ||
      JS_ToInt32(ctx, &w, argv[2]) < 0 || JS_ToInt32(ctx, &h, argv[3]) < 0 ||
      JS_ToUint32(ctx, &rgb, argv[4]) < 0)
    return JS_EXCEPTION;
  ogm_fb_fill(&rt->fb, x, y, w, h, rgb);
  return JS_UNDEFINED;
}

static JSValue test_clear(JSContext *ctx, JSValueConst this_val, int argc,
                          JSValueConst *argv) {
  (void)this_val;
  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  uint32_t rgb;
  if (argc < 1)
    return JS_ThrowTypeError(ctx, "ogmrt: clear requires rgb");
  if (JS_ToUint32(ctx, &rgb, argv[0]) < 0)
    return JS_EXCEPTION;
  ogm_fb_fill(&rt->fb, 0, 0, rt->fb.w, rt->fb.h, rgb);
  return JS_UNDEFINED;
}

int ogm_set_js_prop(JSContext *ctx, JSValueConst obj, const char *name,
                    JSValue value) {
  return JS_IsException(value) ? -1 : JS_SetPropertyStr(ctx, obj, name, value);
}

static int set_fn(JSContext *ctx, JSValueConst obj, const char *name,
                  JSCFunction *fn, int argc) {
  return ogm_set_js_prop(ctx, obj, name, JS_NewCFunction(ctx, fn, name, argc));
}

static JSValue logical_object(ogm_rt_t *rt) {
  JSContext *ctx = rt->ctx;
  JSValue logical = JS_NewObject(ctx);
  if (JS_IsException(logical))
    return logical;
  if (ogm_set_js_prop(ctx, logical, "w", JS_NewInt32(ctx, rt->fb.w)) < 0 ||
      ogm_set_js_prop(ctx, logical, "h", JS_NewInt32(ctx, rt->fb.h)) < 0) {
    JS_FreeValue(ctx, logical);
    return JS_EXCEPTION;
  }
  return logical;
}

static JSValue test_object(JSContext *ctx) {
  JSValue test = JS_NewObject(ctx);
  if (JS_IsException(test))
    return test;
  if (set_fn(ctx, test, "fill", test_fill, 5) < 0 ||
      set_fn(ctx, test, "clear", test_clear, 1) < 0) {
    JS_FreeValue(ctx, test);
    return JS_EXCEPTION;
  }
  return test;
}

static int install_tick_getter(JSContext *ctx, JSValueConst obj) {
  JSAtom key = JS_NewAtom(ctx, "tick");
  if (key == JS_ATOM_NULL)
    return -1;
  JSValue value =
      JS_NewCFunction2(ctx, (JSCFunctionType){.getter = tick_number}.generic,
                       "get tick", 0, JS_CFUNC_getter, 0);
  int status = JS_IsException(value)
                   ? -1
                   : JS_DefinePropertyGetSet(ctx, obj, key, value, JS_UNDEFINED,
                                             JS_PROP_ENUMERABLE);
  JS_FreeAtom(ctx, key);
  return status;
}

int ogm_install_bindings(ogm_rt_t *rt, const ogm_opts_t *opts) {
  JSContext *ctx = rt->ctx;
  rt->api = JS_NewObject(ctx);
  if (JS_IsException(rt->api))
    return -1;
  JSValueConst ogm = rt->api;
  const char *pad_id = opts->pad_id ? opts->pad_id : "generic-standard";
  if (ogm_set_js_prop(ctx, ogm, "version", JS_NewString(ctx, OGM_VERSION)) <
          0 ||
      ogm_set_js_prop(ctx, ogm, "logical", logical_object(rt)) < 0 ||
      (opts->entry && ogm_set_js_prop(ctx, ogm, "entry",
                                      JS_NewString(ctx, opts->entry)) < 0) ||
      install_tick_getter(ctx, ogm) < 0 ||
      ogm_set_js_prop(ctx, ogm, "__padId", JS_NewString(ctx, pad_id)) < 0 ||
      ogm_set_js_prop(ctx, ogm, "__seed", JS_NewUint32(ctx, opts->seed)) < 0 ||
      ogm_set_js_prop(ctx, ogm, "__epoch", JS_NewFloat64(ctx, rt->epoch_ms)) <
          0 ||
      ogm_set_js_prop(ctx, ogm, "__realTime",
                      JS_NewBool(ctx, opts->real_time)) < 0 ||
      set_fn(ctx, ogm, "__padMask", pad_mask, 0) < 0 ||
      set_fn(ctx, ogm, "__now", time_now, 0) < 0 ||
      set_fn(ctx, ogm, "__readFile", ogm_read_asset, 1) < 0 ||
      set_fn(ctx, ogm, "__decodeText", ogm_decode_text, 1) < 0 ||
      set_fn(ctx, ogm, "__log", console_log, 2) < 0 ||
      set_fn(ctx, ogm, "exit", request_exit, 1) < 0 ||
      ogm_install_player(ctx, ogm) < 0 ||
      ogm_bind_input(ctx, ogm) < 0 ||
      ogm_bind_sys(ctx, ogm) < 0 ||
      ogm_bind_fs(ctx, ogm) < 0 ||
      (opts->test_api &&
       ogm_set_js_prop(ctx, ogm, "__test", test_object(ctx)) < 0))
    return -1;
  JSValue global = JS_GetGlobalObject(ctx);
  int status = ogm_set_js_prop(ctx, global, "ogm", JS_DupValue(ctx, ogm));
  JS_FreeValue(ctx, global);
  return status;
}
