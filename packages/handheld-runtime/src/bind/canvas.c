#include "canvas_internal.h"

#include <stdio.h>
#include <string.h>

#include "runtime.h"
#include "subset_gen.h"

static JSValue unavailable_name(JSContext *ctx, const char *scope,
                                const char *before, const char *name,
                                size_t length, const char *after) {
  size_t capacity = sizeof(OGM_MINI_UNAVAILABLE_PREFIX OGM_MINI_UNAVAILABLE_SUFFIX) +
                    strlen(scope) + strlen(before) + length + strlen(after);
  char *message = js_malloc(ctx, capacity);
  if (!message)
    return JS_EXCEPTION;
  size_t start = (size_t)snprintf(message, capacity, "%s%s%s",
                                 OGM_MINI_UNAVAILABLE_PREFIX, scope, before);
  memcpy(message + start, name, length);
  size_t end = start + length;
  snprintf(message + end, capacity - end, "%s%s", after,
           OGM_MINI_UNAVAILABLE_SUFFIX);
  JSValue result = ogm_throw_message(ctx, JS_NewTypeError(ctx, "%s", ""),
                                     message, capacity - 1);
  js_free(ctx, message);
  return result;
}

JSValue ogm_canvas_unavailable(JSContext *ctx, const char *api) {
  return unavailable_name(ctx, "", "", api, strlen(api), "");
}

static const char *display_name(JSContext *ctx, JSValueConst value,
                                size_t *length) {
  if (!JS_IsSymbol(value))
    return JS_ToCStringLen(ctx, length, value);
  JSValue description = JS_GetPropertyStr(ctx, value, "description");
  if (JS_IsException(description))
    return NULL;
  if (JS_IsUndefined(description))
    description = JS_NewString(ctx, "");
  if (JS_IsException(description))
    return NULL;
  const char *name = JS_ToCStringLen(ctx, length, description);
  JS_FreeValue(ctx, description);
  return name;
}

static JSValue unavailable_property(JSContext *ctx, JSValueConst this_val,
                                    int argc, JSValueConst *argv, int magic,
                                    JSValueConst *data) {
  (void)this_val;
  (void)magic;
  JSValueConst key = argc >= 2 ? argv[1] : JS_UNDEFINED;
  const char *scope = JS_ToCString(ctx, data[0]);
  if (!scope)
    return JS_EXCEPTION;

  size_t length;
  const char *name = display_name(ctx, key, &length);
  JSValue result = JS_EXCEPTION;
  if (name) {
    bool symbol = JS_IsSymbol(key);
    result = unavailable_name(ctx, scope, symbol ? ".Symbol(" : ".", name,
                              length, symbol ? ")" : "");
    JS_FreeCString(ctx, name);
  }
  JS_FreeCString(ctx, scope);
  return result;
}

int ogm_mini_guard(JSContext *ctx, JSValueConst surface, const char *name) {
  JSValue scope = JS_NewString(ctx, name);
  JSValue target = JS_NewObjectProto(ctx, JS_NULL);
  JSValue handler = JS_NewObjectProto(ctx, JS_NULL);
  JSValue trap = JS_UNDEFINED;
  JSValue proxy = JS_UNDEFINED;
  int status = -1;
  if (JS_IsException(scope) || JS_IsException(target) || JS_IsException(handler))
    goto done;
  trap = JS_NewCFunctionData(ctx, unavailable_property, 2, 0, 1, &scope);
  if (JS_IsException(trap) ||
      JS_SetPropertyStr(ctx, handler, "get", JS_DupValue(ctx, trap)) < 0 ||
      JS_SetPropertyStr(ctx, handler, "set", JS_DupValue(ctx, trap)) < 0)
    goto done;
  proxy = JS_NewProxy(ctx, target, handler);
  if (!JS_IsException(proxy) && JS_SetPrototype(ctx, surface, proxy) >= 0)
    status = JS_FreezeObject(ctx, surface);

done:
  JS_FreeValue(ctx, proxy);
  JS_FreeValue(ctx, trap);
  JS_FreeValue(ctx, handler);
  JS_FreeValue(ctx, target);
  JS_FreeValue(ctx, scope);
  return status;
}

static void finalize_canvas(JSRuntime *rt, JSValueConst holder) {
  ogm_canvas_t *canvas = ogm_canvas_state(holder);
  if (canvas) {
    ogm_canvas_free_fonts(rt, canvas->fonts);
    js_free_rt(rt, canvas);
  }
}

static void mark_canvas(JSRuntime *rt, JSValueConst holder, JS_MarkFunc *mark) {
  const ogm_canvas_t *canvas = ogm_canvas_state(holder);
  if (canvas)
    ogm_canvas_mark_fonts(rt, canvas->fonts, mark);
}

static JSValue create_holder(JSContext *ctx, ogm_fb_t *fb) {
  const JSClassDef class_def = {.class_name = "OgmCanvasState",
                                .finalizer = finalize_canvas,
                                .gc_mark = mark_canvas};
  JSRuntime *rt = JS_GetRuntime(ctx);
  JSClassID id = JS_INVALID_CLASS_ID;
  JS_NewClassID(rt, &id);
  if (JS_NewClass(rt, id, &class_def) < 0)
    return JS_ThrowOutOfMemory(ctx);
  JSValue holder = JS_NewObjectClass(ctx, id);
  if (JS_IsException(holder))
    return holder;
  ogm_canvas_t *canvas = js_mallocz(ctx, sizeof(*canvas));
  if (!canvas) {
    JS_FreeValue(ctx, holder);
    return JS_EXCEPTION;
  }
  canvas->fb = fb;
  canvas->current = ogm_draw_state_default();
  JS_SetOpaque(holder, canvas);
  return holder;
}

static int add_accessor(JSContext *ctx, JSValueConst obj, const char *name,
                        int key, JSValueConst holder) {
  JSAtom prop = JS_NewAtom(ctx, name);
  if (prop == JS_ATOM_NULL)
    return -1;
  JSValue get = JS_NewCFunctionData2(ctx, ogm_canvas_get_style, name, 0, key, 1,
                                     &holder);
  JSValue set = JS_IsException(get)
                    ? JS_EXCEPTION
                    : JS_NewCFunctionData2(ctx, ogm_canvas_set_style, name, 1,
                                           key, 1, &holder);
  int status = -1;
  if (JS_IsException(get) || JS_IsException(set)) {
    JS_FreeValue(ctx, get);
    JS_FreeValue(ctx, set);
  } else {
    status = JS_DefinePropertyGetSet(ctx, obj, prop, get, set,
                                     JS_PROP_ENUMERABLE | JS_PROP_THROW);
  }
  JS_FreeAtom(ctx, prop);
  return status;
}

static int verify_members(JSContext *ctx, JSValueConst obj,
                          const char *const *members, size_t count) {
  for (size_t i = 0; i < count; i++) {
    JSAtom prop = JS_NewAtom(ctx, members[i]);
    if (prop == JS_ATOM_NULL)
      return -1;
    int present = JS_HasProperty(ctx, obj, prop);
    JS_FreeAtom(ctx, prop);
    if (present <= 0) {
      if (!present)
        JS_ThrowInternalError(ctx, "ogmrt: Mini subset member %s has no binding", members[i]);
      return -1;
    }
  }
  return 0;
}

static JSValue create_context(JSContext *ctx, JSValueConst holder) {
  static const struct {
    const char *name;
    int key;
    int arguments; // -1 denotes an accessor pair.
  } ops[] = {
      {"drawImage", OGM_DRAW_IMAGE, 3},
      {"fillRect", OGM_FILL_RECT, 4},
      {"clearRect", OGM_CLEAR_RECT, 4},
      {"fillText", OGM_FILL_TEXT, 3},
      {"save", OGM_SAVE, 0},
      {"restore", OGM_RESTORE, 0},
      {"fillStyle", OGM_FILL_STYLE, -1},
      {"font", OGM_FONT, -1},
      {"textAlign", OGM_TEXT_ALIGN, -1},
      {"textBaseline", OGM_TEXT_BASELINE, -1},
      {"globalAlpha", OGM_GLOBAL_ALPHA, -1},
      {"globalCompositeOperation", OGM_COMPOSITE, -1},
      {"translate", OGM_TRANSLATE, 2},
      {"scale", OGM_SCALE, 2},
      {"imageSmoothingEnabled", OGM_SMOOTHING, -1},
  };
  static const char *const members[] = OGM_MINI_CONTEXT;
  enum { COUNT = sizeof(ops) / sizeof(*ops) };
  _Static_assert(COUNT == sizeof(members) / sizeof(*members),
                 "Mini context binding differs from subset");
  JSValue context = JS_NewObjectProto(ctx, JS_NULL);
  if (JS_IsException(context))
    return context;
  for (size_t i = 0; i < COUNT; i++) {
    const char *name = ops[i].name;
    int key = ops[i].key;
    int args = ops[i].arguments;
    int status = args < 0
                     ? add_accessor(ctx, context, name, key, holder)
                     : ogm_set_js_prop(ctx, context, name,
                                        JS_NewCFunctionData2(ctx, ogm_canvas_draw,
                                                               name, args, key,
                                                               1, &holder));
    if (status < 0)
      goto fail;
  }
  if (verify_members(ctx, context, members, COUNT) < 0 ||
      ogm_mini_guard(ctx, context, "CanvasRenderingContext2D") < 0)
    goto fail;
  return context;

fail:
  JS_FreeValue(ctx, context);
  return JS_EXCEPTION;
}

static JSValue get_context(JSContext *ctx, JSValueConst this_val, int argc,
                           JSValueConst *argv, int magic, JSValueConst *data) {
  (void)this_val;
  (void)magic;
  JSValueConst arg = argc ? argv[0] : JS_UNDEFINED;
  size_t length;
  const char *kind = display_name(ctx, arg, &length);
  if (!kind)
    return JS_EXCEPTION;
  JSValue result;
  if (JS_IsString(arg) && length == 2 && memcmp(kind, "2d", 2) == 0) {
    result = JS_DupValue(ctx, data[0]);
  } else {
    bool symbol = JS_IsSymbol(arg);
    result = unavailable_name(ctx, "canvas.getContext", symbol ? "('Symbol(" : "('",
                              kind, length, symbol ? ")')" : "')");
  }
  JS_FreeCString(ctx, kind);
  return result;
}

static JSValue create_canvas(JSContext *ctx, const ogm_fb_t *fb,
                             JSValueConst context) {
  static const char *const members[] = OGM_MINI_CANVAS;
  _Static_assert(sizeof(members) / sizeof(*members) == 3,
                 "Mini canvas binding differs from subset");
  JSValue canvas = JS_NewObjectProto(ctx, JS_NULL);
  if (JS_IsException(canvas))
    return canvas;
  if (ogm_set_js_prop(ctx, canvas, "width", JS_NewInt32(ctx, fb->w)) < 0 ||
      ogm_set_js_prop(ctx, canvas, "height", JS_NewInt32(ctx, fb->h)) < 0 ||
      ogm_set_js_prop(ctx, canvas, "getContext",
                      JS_NewCFunctionData2(ctx, get_context, "getContext", 1,
                                             0, 1, &context)) < 0 ||
      verify_members(ctx, canvas, members, 3) < 0 ||
      ogm_mini_guard(ctx, canvas, "canvas") < 0) {
    JS_FreeValue(ctx, canvas);
    return JS_EXCEPTION;
  }
  return canvas;
}

static JSValue noop(JSContext *ctx, JSValueConst this_val, int argc,
                    JSValueConst *argv) {
  (void)ctx;
  (void)this_val;
  (void)argc;
  (void)argv;
  return JS_UNDEFINED;
}

static int install_document(JSContext *ctx) {
  JSValue doc = JS_NewObjectProto(ctx, JS_NULL);
  if (JS_IsException(doc))
    return -1;
  if (ogm_set_js_prop(ctx, doc, "referrer", JS_NewString(ctx, "https://player.ogm.invalid/")) < 0 ||
      ogm_set_js_prop(ctx, doc, "hidden", JS_FALSE) < 0 ||
      ogm_set_js_prop(ctx, doc, "visibilityState", JS_NewString(ctx, "visible")) < 0 ||
      ogm_set_js_prop(ctx, doc, "pointerLockElement", JS_NULL) < 0 ||
      ogm_set_js_prop(ctx, doc, "addEventListener", JS_NewCFunction(ctx, noop, "addEventListener", 2)) < 0 ||
      ogm_set_js_prop(ctx, doc, "removeEventListener", JS_NewCFunction(ctx, noop, "removeEventListener", 2)) < 0 ||
      ogm_mini_guard(ctx, doc, "document") < 0) {
    JS_FreeValue(ctx, doc);
    return -1;
  }
  JSValue global = JS_GetGlobalObject(ctx);
  int status = ogm_set_js_prop(ctx, global, "document", doc);
  JS_FreeValue(ctx, global);
  return status;
}

static JSValue unavailable_binding(JSContext *ctx, JSValueConst this_val,
                                   int argc, JSValueConst *argv, int magic,
                                   JSValueConst *data) {
  (void)this_val;
  (void)argc;
  (void)argv;
  (void)magic;
  const char *name = JS_ToCString(ctx, data[0]);
  if (!name)
    return JS_EXCEPTION;
  JSValue result = ogm_canvas_unavailable(ctx, name);
  JS_FreeCString(ctx, name);
  return result;
}

static int block_mini_bindings(JSContext *ctx, JSValueConst object,
                               const char *const *names, size_t count) {
  for (size_t i = 0; i < count; i++) {
    const char *member = strrchr(names[i], '.');
    JSValue name = JS_NewString(ctx, names[i]);
    if (JS_IsException(name))
      return -1;
    JSValue reject = JS_NewCFunctionData(ctx, unavailable_binding, 0, 0, 1, &name);
    JS_FreeValue(ctx, name);
    if (JS_IsException(reject))
      return -1;
    JSAtom prop = JS_NewAtom(ctx, member ? member + 1 : names[i]);
    if (prop == JS_ATOM_NULL) {
      JS_FreeValue(ctx, reject);
      return -1;
    }
    int status = JS_DefinePropertyGetSet(ctx, object, prop,
                                        JS_DupValue(ctx, reject), reject,
                                        JS_PROP_THROW);
    JS_FreeAtom(ctx, prop);
    if (status < 0)
      return -1;
  }
  return 0;
}

static int install_realm_guards(JSContext *ctx) {
  static const char *const globals[] = OGM_MINI_BLOCKED_GLOBALS;
  static const char *const navigator_members[] = OGM_MINI_BLOCKED_NAVIGATOR;
  JSValue global = JS_GetGlobalObject(ctx);
  JSValue performance = JS_GetPropertyStr(ctx, global, "performance");
  JSValue navigator = JS_IsException(performance)
                          ? JS_EXCEPTION
                          : JS_GetPropertyStr(ctx, global, "navigator");
  int status = -1;
  if (!JS_IsException(navigator) &&
      ogm_mini_guard(ctx, performance, "performance") >= 0 &&
      block_mini_bindings(ctx, global, globals, sizeof(globals) / sizeof(*globals)) >= 0 &&
      block_mini_bindings(ctx, navigator, navigator_members,
                          sizeof(navigator_members) / sizeof(*navigator_members)) >= 0)
    status = install_document(ctx);
  JS_FreeValue(ctx, navigator);
  JS_FreeValue(ctx, performance);
  JS_FreeValue(ctx, global);
  return status;
}

int ogm_install_canvas(ogm_rt_t *rt) {
  JSContext *ctx = rt->ctx;
  JSValue holder = create_holder(ctx, &rt->fb);
  if (JS_IsException(holder))
    return -1;
  JSValue context = create_context(ctx, holder);
  int status = -1;
  if (!JS_IsException(context) &&
      ogm_set_js_prop(ctx, rt->api, "canvas", create_canvas(ctx, &rt->fb, context)) >= 0 &&
      ogm_set_js_prop(ctx, rt->api, "registerBitmapFont",
                      JS_NewCFunctionData2(ctx, ogm_canvas_register_font,
                                             "registerBitmapFont", 2, 0, 1,
                                             &holder)) >= 0)
    status = install_realm_guards(ctx);
  JS_FreeValue(ctx, context);
  JS_FreeValue(ctx, holder);
  return status;
}
