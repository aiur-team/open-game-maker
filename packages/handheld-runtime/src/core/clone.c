#include <stdlib.h>
#include <string.h>

#include "clone.h"

uint8_t *ogm_clone_write(JSContext *ctx, JSValueConst value, size_t *length) {
  uint8_t *serialized =
      JS_WriteObject(ctx, length, value, JS_WRITE_OBJ_STRUCTURED_CLONE);
  if (!serialized)
    return NULL;
  uint8_t *message = malloc(*length);
  if (message)
    memcpy(message, serialized, *length);
  else {
    *length = 0;
    JS_ThrowOutOfMemory(ctx);
  }
  js_free(ctx, serialized);
  return message;
}

JSValue ogm_clone_read(JSContext *ctx, const uint8_t *data, size_t length) {
  return JS_ReadObject(ctx, data, length, JS_READ_OBJ_STRUCTURED_CLONE);
}

static JSValue structured_clone(JSContext *ctx, JSValueConst this_val, int argc,
                                JSValueConst *argv) {
  (void)this_val;
  if (!argc)
    return JS_ThrowTypeError(ctx, "structuredClone requires a value");
  size_t length;
  uint8_t *serialized =
      JS_WriteObject(ctx, &length, argv[0], JS_WRITE_OBJ_STRUCTURED_CLONE);
  if (!serialized)
    return JS_EXCEPTION;
  JSValue result = ogm_clone_read(ctx, serialized, length);
  js_free(ctx, serialized);
  return result;
}

int ogm_install_clone(JSContext *ctx) {
  JSValue function = JS_NewCFunction(ctx, structured_clone, "structuredClone", 1);
  if (JS_IsException(function))
    return -1;
  JSValue global = JS_GetGlobalObject(ctx);
  int result = JS_DefinePropertyValueStr(ctx, global, "structuredClone",
                                         function, JS_PROP_C_W_E);
  JS_FreeValue(ctx, global);
  return result < 0 ? -1 : 0;
}
