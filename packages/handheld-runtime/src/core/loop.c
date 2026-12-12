#include <stdlib.h>

#include "runtime.h"

void ogm_track_rejection(JSContext *ctx, JSValueConst promise,
                         JSValueConst reason, bool handled, void *opaque) {
  ogm_rt_t *rt = opaque;
  if (handled) {
    for (ogm_rejection_t **link = &rt->rejections; *link;
         link = &(*link)->next) {
      ogm_rejection_t *item = *link;
      if (JS_IsStrictEqual(ctx, item->promise, promise)) {
        *link = item->next;
        JS_FreeValue(ctx, item->promise);
        JS_FreeValue(ctx, item->reason);
        js_free_rt(rt->js, item);
        break;
      }
    }
    return;
  }
  ogm_rejection_t *item = js_malloc_rt(rt->js, sizeof(*item));
  if (!item) {
    rt->rejection_alloc_failed = true;
    return;
  }
  item->promise = JS_DupValue(ctx, promise);
  item->reason = JS_DupValue(ctx, reason);
  item->next = rt->rejections;
  rt->rejections = item;
}

int ogm_drain_jobs(ogm_rt_t *rt) {
  JSContext *ctx;
  int status;
  while ((status = JS_ExecutePendingJob(rt->js, &ctx)) > 0) {
  }
  if (status < 0)
    return ogm_report_exception(rt);
  if (rt->rejection_alloc_failed)
    return ogm_oom(rt, false);
  while (rt->rejections) {
    ogm_rejection_t *item = rt->rejections;
    rt->rejections = item->next;
    if (JS_IsUndefined(rt->on_player_rejection)) {
      status = ogm_report_error(rt, item->reason);
    } else {
      JSValue result = JS_Call(rt->ctx, rt->on_player_rejection, JS_UNDEFINED,
                               1, &item->reason);
      status = JS_IsException(result) ? ogm_report_exception(rt) : OGM_OK;
      JS_FreeValue(rt->ctx, result);
    }
    JS_FreeValue(rt->ctx, item->promise);
    JS_FreeValue(rt->ctx, item->reason);
    js_free_rt(rt->js, item);
    if (status != OGM_OK)
      return status;
  }
  return OGM_OK;
}

int ogm_run_tick(ogm_rt_t *rt, uint32_t tick) {
  if (rt->binding_status != OGM_OK)
    return rt->binding_status;
  rt->alloc_failed = false;
  rt->tick = tick;
  rt->now_ms = rt->real_time ? ogm_monotonic_ms() - rt->wall_origin_ms
                             : tick * 1000.0 / 60.0;
  JSContext *ctx = rt->ctx;
  JSValue argv[] = {JS_NewUint32(ctx, tick), JS_NewFloat64(ctx, rt->now_ms)};
  JSValue result = JS_Call(ctx, rt->run_frame, JS_UNDEFINED, 2, argv);
  JS_FreeValue(ctx, argv[0]);
  JS_FreeValue(ctx, argv[1]);
  if (JS_IsException(result))
    return ogm_report_exception(rt);
  JS_FreeValue(ctx, result);
  int status = ogm_drain_jobs(rt);
  if (status != OGM_OK)
    return status;

  size_t count = rt->hook_count;
  for (size_t i = 0; i < count; i++) {
    ogm_tick_hook_t hook = rt->hooks[i];
    hook.fn(hook.user, tick);
    if (JS_HasException(ctx))
      return ogm_report_exception(rt);
    if (rt->binding_status != OGM_OK)
      return rt->binding_status;
  }
  return OGM_OK;
}

void ogm_rt_on_tick(ogm_rt_t *rt, void (*fn)(void *user, uint32_t tick),
                    void *user) {
  if (rt->binding_status != OGM_OK || !fn)
    return;
  ogm_tick_hook_t *hooks =
      realloc(rt->hooks, (rt->hook_count + 1) * sizeof(*hooks));
  if (!hooks) {
    rt->binding_status = ogm_oom(rt, false);
    return;
  }
  rt->hooks = hooks;
  rt->hooks[rt->hook_count++] = (ogm_tick_hook_t){fn, user};
}
