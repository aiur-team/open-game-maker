#include <stdio.h>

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
  return 0;
}
