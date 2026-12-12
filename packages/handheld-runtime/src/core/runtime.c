#define _POSIX_C_SOURCE 200809L

#include <errno.h>
#include <inttypes.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include "clone.h"
#include "runtime.h"
#include "worker.h"

#define DEFAULT_MEM_KB 65536u
#define DEFAULT_EPOCH_MS 1767225600000.0
#define STR_VALUE(n) #n
#define STR(n) STR_VALUE(n)

extern const unsigned char ogm_prelude_js[];
extern const size_t ogm_prelude_js_len;
extern const unsigned char ogm_fingerprint_js[];
extern const size_t ogm_fingerprint_js_len;

const char *ogm_rt_version(void) {
  return "ogmrt " OGM_VERSION " quickjs-ng " STR(QJS_VERSION_MAJOR) "." STR(
      QJS_VERSION_MINOR) "." STR(QJS_VERSION_PATCH) QJS_VERSION_SUFFIX;
}

int ogm_oom(ogm_rt_t *rt, bool startup) {
  if (startup)
    fprintf(stderr, "ogmrt: out of memory at startup (OGM_MEM_KB=%zu)\n",
            rt->mem_kb);
  else
    fprintf(
        stderr,
        "ogmrt: out of memory: JS heap limit %zu KB reached at tick %" PRIu32
        "\n",
        rt->mem_kb, rt->tick);
  return OGM_OOM;
}

static void discard_exception(JSContext *ctx) {
  if (JS_HasException(ctx))
    JS_FreeValue(ctx, JS_GetException(ctx));
}

bool ogm_error_is(ogm_rt_t *rt, JSValueConst error, const char *property,
                  JSValueConst expected) {
  JSContext *ctx = rt->ctx;
  JSValue value = JS_GetPropertyStr(ctx, error, property);
  if (JS_IsException(value)) {
    discard_exception(ctx);
    return false;
  }
  bool equal = JS_IsStrictEqual(ctx, value, expected);
  JS_FreeValue(ctx, value);
  return equal;
}

bool ogm_error_is_oom(ogm_rt_t *rt, JSValueConst error) {
  if (JS_IsError(error)) {
    JSContext *ctx = rt->ctx;
    JSValue name = JS_GetPropertyStr(ctx, error, "name");
    if (JS_IsException(name)) {
      discard_exception(ctx);
      return false;
    }
    bool internal = JS_IsStrictEqual(ctx, name, rt->internal_error_name);
    bool syntax = JS_IsStrictEqual(ctx, name, rt->syntax_error_name);
    JS_FreeValue(ctx, name);
    if (!internal && !syntax)
      return false;
    // QuickJS reports regexp compilation OOM as SyntaxError and the
    // regexp replace fast path can use an expanded InternalError message.
    JSValue message = JS_GetPropertyStr(ctx, error, "message");
    if (JS_IsException(message)) {
      discard_exception(ctx);
      return false;
    }
    bool oom = JS_IsStrictEqual(ctx, message, rt->oom_message) ||
               (internal &&
                JS_IsStrictEqual(ctx, message, rt->regexp_oom_message));
    JS_FreeValue(ctx, message);
    return oom;
  }
  // QuickJS throws null if allocating the exception itself failed.
  if (JS_IsNull(error) || JS_IsUninitialized(error)) {
    if (rt->alloc_failed)
      return true;
    JSMemoryUsage memory;
    JS_ComputeMemoryUsage(rt->js, &memory);
    size_t limit = rt->mem_kb * 1024u;
    return limit <= 4096u || (uintmax_t)memory.malloc_size >= limit - 4096u;
  }
  return false;
}

static const char *property_text(JSContext *ctx, JSValueConst error,
                                 const char *property) {
  JSValue value = JS_GetPropertyStr(ctx, error, property);
  const char *text = NULL;
  if (!JS_IsException(value) && !JS_IsUndefined(value))
    text = JS_ToCString(ctx, value);
  JS_FreeValue(ctx, value);
  discard_exception(ctx);
  return text;
}

bool ogm_init_error_strings(ogm_rt_t *rt) {
  JSContext *ctx = rt->ctx;
  rt->oom_message = JS_NewString(ctx, "out of memory");
  rt->regexp_oom_message = JS_NewString(ctx, "out of memory in regexp execution");
  rt->internal_error_name = JS_NewString(ctx, "InternalError");
  rt->syntax_error_name = JS_NewString(ctx, "SyntaxError");
  return !JS_IsException(rt->oom_message) &&
         !JS_IsException(rt->regexp_oom_message) &&
         !JS_IsException(rt->internal_error_name) &&
         !JS_IsException(rt->syntax_error_name);
}

void ogm_free_error_strings(ogm_rt_t *rt) {
  JSContext *ctx = rt->ctx;
  JS_FreeValue(ctx, rt->oom_message);
  JS_FreeValue(ctx, rt->regexp_oom_message);
  JS_FreeValue(ctx, rt->internal_error_name);
  JS_FreeValue(ctx, rt->syntax_error_name);
}

int ogm_report_error(ogm_rt_t *rt, JSValueConst error) {
  if (ogm_error_is_oom(rt, error))
    return ogm_oom(rt, false);
  JSContext *ctx = rt->ctx;
  const char *name = NULL;
  const char *message;
  const char *stack = NULL;
  if (JS_IsError(error)) {
    name = property_text(ctx, error, "name");
    message = property_text(ctx, error, "message");
    stack = property_text(ctx, error, "stack");
  } else {
    message = JS_ToCString(ctx, error);
    discard_exception(ctx);
  }
  fprintf(stderr, "ogmrt: uncaught %s: %s\n", name ? name : "Error",
          message ? message : "<exception unavailable>");
  if (stack && *stack)
    fprintf(stderr, "%s%s", stack,
            stack[strlen(stack) - 1] == '\n' ? "" : "\n");
  JS_FreeCString(ctx, name);
  JS_FreeCString(ctx, message);
  JS_FreeCString(ctx, stack);
  return OGM_UNCAUGHT;
}

int ogm_report_exception(ogm_rt_t *rt) {
  JSValue error = JS_GetException(rt->ctx);
  int status = ogm_report_error(rt, error);
  JS_FreeValue(rt->ctx, error);
  return status;
}

static int interrupt(JSContext *ctx, void *opaque) {
  (void)ctx;
  ogm_rt_t *rt = opaque;
  if (rt->measuring_work)
    rt->work_units++;
  return 0;
}

static int read_environment(size_t *mem_kb, double *epoch_ms) {
  const char *memory = getenv("OGM_MEM_KB");
  *mem_kb = DEFAULT_MEM_KB;
  if (memory) {
    char *end;
    errno = 0;
    uintmax_t value = strtoumax(memory, &end, 10);
    if (memory[0] < '0' || memory[0] > '9' || *end || errno == ERANGE ||
        !value || value > SIZE_MAX / 1024u) {
      fputs("ogmrt: OGM_MEM_KB must be a positive integer in range\n", stderr);
      return OGM_ERROR;
    }
    *mem_kb = (size_t)value;
  }
  const char *epoch = getenv("OGM_EPOCH_MS");
  *epoch_ms = DEFAULT_EPOCH_MS;
  if (epoch) {
    char *end;
    errno = 0;
    double value = strtod(epoch, &end);
    if (end == epoch || *end || errno == ERANGE || !isfinite(value)) {
      fputs("ogmrt: OGM_EPOCH_MS must be a finite number\n", stderr);
      return OGM_ERROR;
    }
    *epoch_ms = value;
  }
  return OGM_OK;
}

static int install_script(ogm_rt_t *rt, const unsigned char *source,
                          size_t length, const char *name) {
  JSValue result =
      JS_Eval(rt->ctx, (const char *)source, length, name, JS_EVAL_TYPE_GLOBAL);
  if (JS_IsException(result))
    return -1;
  JS_FreeValue(rt->ctx, result);
  return 0;
}

static int capture_functions(ogm_rt_t *rt) {
  JSContext *ctx = rt->ctx;
  JSValue global = JS_GetGlobalObject(ctx);
  rt->run_frame = JS_GetPropertyStr(ctx, global, "__ogmTick");
  rt->state_json = JS_GetPropertyStr(ctx, global, "__ogmStateJson");
  JS_FreeValue(ctx, global);
  if (JS_IsException(rt->run_frame) || JS_IsException(rt->state_json))
    return -1;
  if (!JS_IsFunction(ctx, rt->run_frame) ||
      !JS_IsFunction(ctx, rt->state_json)) {
    JS_ThrowTypeError(ctx, "embedded runtime functions missing");
    return -1;
  }
  return 0;
}

static ogm_rt_t *startup_failure(ogm_rt_t *rt, int status, int *status_out) {
  if (status_out)
    *status_out = status;
  ogm_rt_free(rt);
  return NULL;
}

ogm_rt_t *ogm_rt_new(const ogm_opts_t *opts) {
  const ogm_opts_t defaults = {.seed = 1};
  if (!opts)
    opts = &defaults;
  size_t mem_kb;
  double epoch_ms;
  if (read_environment(&mem_kb, &epoch_ms) != OGM_OK)
    return startup_failure(NULL, OGM_ERROR, opts->startup_status);
  int w = opts->w ? opts->w : 320;
  int h = opts->h ? opts->h : 240;
  if (!ogm_fb_valid_size(w, h)) {
    fputs("ogmrt: invalid logical framebuffer dimensions\n", stderr);
    return startup_failure(NULL, OGM_ERROR, opts->startup_status);
  }
  ogm_rt_t *rt = calloc(1, sizeof(*rt));
  if (!rt) {
    fprintf(stderr, "ogmrt: out of memory at startup (OGM_MEM_KB=%zu)\n",
            mem_kb);
    return startup_failure(NULL, OGM_OOM, opts->startup_status);
  }
  rt->api = rt->run_frame = rt->state_json = JS_UNDEFINED;
  rt->oom_message = rt->regexp_oom_message = rt->internal_error_name =
      rt->syntax_error_name = JS_UNDEFINED;
  rt->bundle_fd = -1;
  rt->epoch_ms = epoch_ms;
  rt->mem_kb = mem_kb;
  rt->seed = opts->seed;
  rt->real_time = opts->real_time;
  rt->worker_sync = opts->worker_sync;
  rt->measuring_work = true;
  rt->wall_origin_ms = ogm_monotonic_ms();

  rt->js = JS_NewRuntime2(&ogm_heap_allocator, rt);
  if (!rt->js)
    goto startup_oom;
  JS_SetMemoryLimit(rt->js, rt->mem_kb * 1024u);
  JS_SetInterruptHandler(rt->js, interrupt, rt);
  JS_SetHostPromiseRejectionTracker(rt->js, ogm_track_rejection, rt);
  rt->ctx = JS_NewContext(rt->js);
  if (!rt->ctx || ogm_fb_init(&rt->fb, w, h) != 0)
    goto startup_oom;
  JS_SetContextOpaque(rt->ctx, rt);
  JS_SetRuntimeOpaque(rt->js, rt);

  if (!ogm_init_error_strings(rt))
    goto startup_oom;
  if (opts->bundle_dir) {
    int status = ogm_set_bundle_dir(rt, opts->bundle_dir);
    if (status != OGM_OK)
      return startup_failure(rt, status, opts->startup_status);
    rt->bundle_dir_fixed = true;
  }
  if (ogm_install_bindings(rt, opts) < 0 || ogm_install_clone(rt->ctx) < 0 ||
      ogm_install_worker(rt) < 0 ||
      install_script(rt, ogm_prelude_js, ogm_prelude_js_len, "ogm:prelude") <
          0 ||
      install_script(rt, ogm_fingerprint_js, ogm_fingerprint_js_len,
                     "ogm:fingerprint") < 0 ||
      capture_functions(rt) < 0) {
    JSValue error = JS_GetException(rt->ctx);
    int status = ogm_error_is_oom(rt, error) ? ogm_oom(rt, true)
                                            : ogm_report_error(rt, error);
    JS_FreeValue(rt->ctx, error);
    return startup_failure(rt, status, opts->startup_status);
  }
  if (opts->startup_status)
    *opts->startup_status = OGM_OK;
  return rt;

startup_oom:
  return startup_failure(rt, ogm_oom(rt, true), opts->startup_status);
}

static JSValue compile_script(ogm_rt_t *rt, const char *source, size_t length,
                              const char *path) {
  JSContext *ctx = rt->ctx;
  size_t path_length = strlen(path);
  if (path_length >= 4 && strcmp(path + path_length - 4, ".mjs") == 0)
    return JS_Eval(ctx, source, length, path,
                   JS_EVAL_TYPE_MODULE | JS_EVAL_FLAG_COMPILE_ONLY);

  // JS_DetectModule in 0.18.0 accepts strict-valid scripts as modules and uses
  // a separate unconstrained runtime. Compile globals first so legacy tick() is
  // visible on globalThis.
  JSValue script = JS_Eval(ctx, source, length, path,
                           JS_EVAL_TYPE_GLOBAL | JS_EVAL_FLAG_COMPILE_ONLY);
  if (!JS_IsException(script))
    return script;
  JSValue script_error = JS_GetException(ctx);
  if (!ogm_error_is(rt, script_error, "name", rt->syntax_error_name) ||
      ogm_error_is_oom(rt, script_error))
    return JS_Throw(ctx, script_error);

  JSValue module = JS_Eval(ctx, source, length, path,
                           JS_EVAL_TYPE_MODULE | JS_EVAL_FLAG_COMPILE_ONLY);
  if (JS_IsException(module)) {
    JSValue module_error = JS_GetException(ctx);
    if (ogm_error_is(rt, module_error, "name", rt->syntax_error_name) &&
        !ogm_error_is_oom(rt, module_error)) {
      JS_FreeValue(ctx, module_error);
      return JS_Throw(ctx, script_error);
    }
    JS_FreeValue(ctx, script_error);
    return JS_Throw(ctx, module_error);
  }
  JS_FreeValue(ctx, script_error);
  return module;
}

int ogm_rt_eval_host(ogm_rt_t *rt, const char *path) {
  if (rt->binding_status != OGM_OK)
    return rt->binding_status;
  rt->alloc_failed = false;
  char *source;
  size_t length;
  int status = ogm_read_source(rt, path, &source, &length);
  if (status != OGM_OK)
    return status;
  JSValue compiled = compile_script(rt, source, length, path);
  js_free(rt->ctx, source);
  if (JS_IsException(compiled))
    return ogm_report_exception(rt);
  JSValue result = JS_EvalFunction(rt->ctx, compiled);
  if (JS_IsException(result))
    return ogm_report_exception(rt);
  JS_FreeValue(rt->ctx, result);
  return ogm_drain_jobs(rt);
}

int ogm_rt_eval_bundle(ogm_rt_t *rt, const char *path) {
  if (!rt->bundle_dir_fixed) {
    const char *slash = strrchr(path, '/');
    char *dir = slash
                    ? strndup(path, slash == path ? 1u : (size_t)(slash - path))
                    : strdup(".");
    if (!dir)
      return ogm_oom(rt, false);
    int status = ogm_set_bundle_dir(rt, dir);
    free(dir);
    if (status != OGM_OK)
      return status;
  }
  return ogm_rt_eval_host(rt, path);
}

int ogm_rt_load_replay_record(ogm_rt_t *rt, const char *path) {
  char *source;
  size_t length;
  int status = ogm_read_source(rt, path, &source, &length);
  if (status != OGM_OK)
    return status;
  JSValue record = JS_ParseJSON(rt->ctx, source, length, path);
  js_free(rt->ctx, source);
  if (JS_IsException(record)) {
    JSValue error = JS_GetException(rt->ctx);
    bool oom = ogm_error_is_oom(rt, error);
    JS_FreeValue(rt->ctx, error);
    if (oom)
      return ogm_oom(rt, false);
    fprintf(stderr, "ogmrt: replay: invalid JSON in %s\n", path);
    return OGM_ERROR;
  }
  if (!JS_IsObject(record) || JS_IsArray(record)) {
    JS_FreeValue(rt->ctx, record);
    fprintf(stderr, "ogmrt: replay: expected an object in %s\n", path);
    return OGM_ERROR;
  }
  if (ogm_set_js_prop(rt->ctx, rt->api, "replayRecord", record) < 0)
    return ogm_report_exception(rt);
  return OGM_OK;
}

int ogm_rt_get_state_json(ogm_rt_t *rt, uint32_t tick, bool trace,
                          const char **json) {
  JSContext *ctx = rt->ctx;
  JSValue argv[] = {JS_NewUint32(ctx, tick), JS_NewBool(ctx, trace)};
  bool measuring = rt->measuring_work;
  rt->measuring_work = measuring && trace;
  rt->alloc_failed = false;
  JSValue result = JS_Call(ctx, rt->state_json, JS_UNDEFINED, 2, argv);
  rt->measuring_work = measuring;
  if (JS_IsException(result))
    return ogm_report_exception(rt);
  *json = JS_ToCString(ctx, result);
  JS_FreeValue(ctx, result);
  return *json ? OGM_OK : ogm_report_exception(rt);
}

void ogm_rt_free_state_json(ogm_rt_t *rt, const char *json) {
  JS_FreeCString(rt->ctx, json);
}

void ogm_rt_add_module(ogm_rt_t *rt, ogm_bind_fn bind) {
  if (rt->binding_status == OGM_OK && bind && bind(rt) < 0) {
    if (JS_HasException(rt->ctx)) {
      rt->binding_status = ogm_report_exception(rt);
    } else {
      fputs("ogmrt: could not install runtime binding\n", stderr);
      rt->binding_status = OGM_ERROR;
    }
  }
}

ogm_fb_t *ogm_rt_fb(ogm_rt_t *rt) { return &rt->fb; }

JSContext *ogm_rt_ctx(ogm_rt_t *rt) { return rt->ctx; }

void ogm_rt_set_pad(ogm_rt_t *rt, uint32_t mask) { rt->pad = mask; }

const char *ogm_rt_bundle_dir(const ogm_rt_t *rt) {
  return rt->bundle_dir ? rt->bundle_dir : ".";
}

uint64_t ogm_rt_work_units(const ogm_rt_t *rt) { return rt->work_units; }

size_t ogm_rt_heap_bytes(const ogm_rt_t *rt) { return rt->heap_bytes; }

size_t ogm_rt_peak_heap_bytes(const ogm_rt_t *rt) {
  return rt->peak_heap_bytes;
}

bool ogm_rt_exit_requested(const ogm_rt_t *rt, int *code) {
  if (code && rt->exit_requested)
    *code = rt->exit_code;
  return rt->exit_requested;
}

void ogm_rt_free(ogm_rt_t *rt) {
  if (!rt)
    return;
  ogm_worker_free(rt);
  if (rt->ctx) {
    JSContext *ctx = rt->ctx;
    JS_SetHostPromiseRejectionTracker(rt->js, NULL, NULL);
    while (rt->rejections) {
      ogm_rejection_t *item = rt->rejections;
      rt->rejections = item->next;
      JS_FreeValue(ctx, item->promise);
      JS_FreeValue(ctx, item->reason);
      js_free_rt(rt->js, item);
    }
    JS_FreeValue(ctx, rt->api);
    JS_FreeValue(ctx, rt->run_frame);
    JS_FreeValue(ctx, rt->state_json);
    ogm_free_error_strings(rt);
    JS_FreeContext(ctx);
  }
  if (rt->js)
    JS_FreeRuntime(rt->js);
  if (rt->bundle_fd >= 0)
    close(rt->bundle_fd);
  free(rt->bundle_dir);
  free(rt->hooks);
  ogm_fb_free(&rt->fb);
  free(rt);
}
