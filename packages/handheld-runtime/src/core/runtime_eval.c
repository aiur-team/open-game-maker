#define _POSIX_C_SOURCE 200809L

#include <stdlib.h>
#include <string.h>

#include "runtime.h"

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
  if (!ogm_error_is(rt, script_error, "name", rt->syntax_error_name))
    return JS_Throw(ctx, script_error);

  JSValue module = JS_Eval(ctx, source, length, path,
                           JS_EVAL_TYPE_MODULE | JS_EVAL_FLAG_COMPILE_ONLY);
  if (JS_IsException(module)) {
    JSValue module_error = JS_GetException(ctx);
    if (ogm_error_is(rt, module_error, "name", rt->syntax_error_name)) {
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
