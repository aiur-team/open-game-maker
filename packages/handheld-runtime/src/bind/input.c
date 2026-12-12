#include "input.h"
#include "device.h"
#include "runtime.h"

static JSValue drain(JSContext *ctx, JSValueConst this_val, int argc,
                     JSValueConst *argv) {
  (void)this_val;
  (void)argc;
  (void)argv;
  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  int32_t pairs[2 * OGM_INPUT_QUEUE];
  size_t count = ogm_input_peek(rt->input, pairs);
  JSValue buffer = JS_NewArrayBufferCopy(ctx, (const uint8_t *)pairs,
                                         2 * count * sizeof(*pairs));
  if (JS_IsException(buffer))
    return buffer;
  JSValue result = JS_NewTypedArray(ctx, 1, &buffer, JS_TYPED_ARRAY_INT32);
  JS_FreeValue(ctx, buffer);
  if (!JS_IsException(result))
    ogm_input_clear(rt->input);
  return result;
}

static JSValue device(JSContext *ctx, JSValueConst this_val, int argc,
                      JSValueConst *argv) {
  (void)this_val;
  (void)argc;
  (void)argv;
  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  return rt->input && rt->input->device ? JS_NewString(ctx, rt->input->device)
                                        : JS_NULL;
}

static JSValue set_pad_mask(JSContext *ctx, JSValueConst this_val, int argc,
                            JSValueConst *argv) {
  (void)this_val;
  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  if (rt->pad_replay)
    return JS_UNDEFINED;
  uint32_t mask = 0;
  if (argc && JS_ToUint32(ctx, &mask, argv[0]) < 0)
    return JS_EXCEPTION;
  ogm_rt_set_pad(rt, mask);
  return JS_UNDEFINED;
}

int ogm_bind_input(JSContext *ctx, JSValueConst ogm) {
  static const JSCFunctionListEntry methods[] = {
      JS_CFUNC_DEF("drain", 0, drain),
      JS_CFUNC_DEF("device", 0, device),
      JS_CFUNC_DEF("setPadMask", 1, set_pad_mask),
  };
  JSValue input = JS_NewObject(ctx);
  if (JS_IsException(input))
    return -1;
  if (JS_SetPropertyFunctionList(ctx, input, methods,
                                 sizeof(methods) / sizeof(*methods)) < 0) {
    JS_FreeValue(ctx, input);
    return -1;
  }
  return ogm_set_js_prop(ctx, ogm, "input", input);
}
