#include <stdio.h>
#include <string.h>

#include "ogm.h"
#include "quickjs.h"

typedef struct {
  ogm_rt_t *rt;
  unsigned calls;
  bool failed;
} test_state_t;

static int register_binding(ogm_rt_t *rt) {
  JSContext *ctx = ogm_rt_ctx(rt);
  JSValue global = JS_GetGlobalObject(ctx);
  JSValue api = JS_GetPropertyStr(ctx, global, "ogm");
  JS_FreeValue(ctx, global);
  if (JS_IsException(api))
    return -1;
  int status = JS_SetPropertyStr(ctx, api, "testBinding", JS_NewInt32(ctx, 40));
  JS_FreeValue(ctx, api);
  return status;
}

static void first_hook(void *user, uint32_t tick) {
  test_state_t *test = user;
  JSContext *ctx = ogm_rt_ctx(test->rt);
  JSValue global = JS_GetGlobalObject(ctx);
  JSValue result = JS_GetPropertyStr(ctx, global, "result");
  int32_t value = 0;
  if (JS_ToInt32(ctx, &value, result) < 0 || value != 42 || tick != 1 ||
      test->calls != 0)
    test->failed = true;
  JS_FreeValue(ctx, result);
  JS_FreeValue(ctx, global);
  test->calls++;
}

static void second_hook(void *user, uint32_t tick) {
  test_state_t *test = user;
  if (tick != 1 || test->calls != 1)
    test->failed = true;
  test->calls++;
}

static JSValue call_with_limited_heap(JSContext *ctx, JSValueConst function,
                                      int argc, JSValueConst *argv) {
  JSRuntime *js = JS_GetRuntime(ctx);
  JSMemoryUsage usage;
  JS_ComputeMemoryUsage(js, &usage);
  // Leave room for the error object, but not for the regexp's working memory.
  JS_SetMemoryLimit(js, (size_t)usage.malloc_size + 4096);
  JSValue result = JS_Call(ctx, function, JS_UNDEFINED, argc, argv);
  JS_SetMemoryLimit(js, usage.malloc_limit);
  return result;
}

static int compile_large_regexp(ogm_rt_t *rt) {
  JSContext *ctx = ogm_rt_ctx(rt);
  JSValue global = JS_GetGlobalObject(ctx);
  JSValue regexp = JS_GetPropertyStr(ctx, global, "RegExp");
  JS_FreeValue(ctx, global);
  if (JS_IsException(regexp))
    return -1;

  char source[8192];
  memset(source, 'a', sizeof(source));
  JSValue pattern = JS_NewStringLen(ctx, source, sizeof(source));
  if (JS_IsException(pattern)) {
    JS_FreeValue(ctx, regexp);
    return -1;
  }

  JSValue result = call_with_limited_heap(ctx, regexp, 1, &pattern);
  JS_FreeValue(ctx, pattern);
  JS_FreeValue(ctx, regexp);
  if (JS_IsException(result))
    return -1;
  JS_FreeValue(ctx, result);
  return 0;
}

static int replace_with_regexp(ogm_rt_t *rt) {
  JSContext *ctx = ogm_rt_ctx(rt);
  // The empty replacement takes QuickJS's regexp deletion path.
  static const char source[] =
      "(() => { const input = 'a'.repeat(4096); const pattern = /(ab|a)*$/g;"
      "return () => input.replace(pattern, ''); })()";
  JSValue replace = JS_Eval(ctx, source, sizeof(source) - 1, "<regexp-test>",
                            JS_EVAL_TYPE_GLOBAL);
  if (JS_IsException(replace))
    return -1;
  JSValue result = call_with_limited_heap(ctx, replace, 0, NULL);
  JS_FreeValue(ctx, replace);
  if (JS_IsException(result))
    return -1;
  JS_FreeValue(ctx, result);
  return 0;
}

static int throw_syntax_error(ogm_rt_t *rt) {
  JS_ThrowSyntaxError(ogm_rt_ctx(rt), "out of memory");
  return -1;
}

static int throw_internal_error(ogm_rt_t *rt) {
  JS_ThrowInternalError(ogm_rt_ctx(rt), "out of memory in regexp execution");
  return -1;
}

static bool reports_binding_status(ogm_bind_fn bind, int expected) {
  ogm_rt_t *rt = ogm_rt_new(NULL);
  if (!rt)
    return false;
  ogm_rt_add_module(rt, bind);
  int status = ogm_run_tick(rt, 0);
  ogm_rt_free(rt);
  return status == expected;
}

int main(int argc, char **argv) {
  if (argc != 2)
    return 1;
  ogm_rt_t *rt = ogm_rt_new(NULL);
  if (!rt)
    return 1;
  test_state_t test = {.rt = rt};
  ogm_rt_add_module(rt, register_binding);
  ogm_rt_on_tick(rt, first_hook, &test);
  ogm_rt_on_tick(rt, second_hook, &test);
  ogm_rt_set_pad(rt, 1);
  int status = ogm_rt_eval_bundle(rt, argv[1]);
  if (!status)
    status = ogm_run_tick(rt, 1);
  ogm_rt_free(rt);
  if (status || test.failed || test.calls != 2) {
    fputs("core-api: binding, pad, or post-microtask tick hooks failed\n",
          stderr);
    return 1;
  }
  if (!reports_binding_status(compile_large_regexp, OGM_OOM)) {
    fputs("core-api: regexp compilation heap exhaustion did not report OOM\n",
          stderr);
    return 1;
  }
  if (!reports_binding_status(replace_with_regexp, OGM_OOM)) {
    fputs("core-api: regexp replacement heap exhaustion did not report OOM\n",
          stderr);
    return 1;
  }
  if (!reports_binding_status(throw_syntax_error, OGM_UNCAUGHT) ||
      !reports_binding_status(throw_internal_error, OGM_UNCAUGHT)) {
    fputs("core-api: ordinary exception reported as regexp OOM\n", stderr);
    return 1;
  }
  return 0;
}
