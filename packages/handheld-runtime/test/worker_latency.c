#define _POSIX_C_SOURCE 200809L

#include <errno.h>
#include <time.h>

#include "runtime.h"

int main(int argc, char **argv) {
  if (argc != 2)
    return 1;
  ogm_rt_t *rt = ogm_rt_new(NULL);
  if (!rt)
    return 1;
  int status = ogm_rt_eval_bundle(rt, argv[1]);
  bool completed = false;
  bool busy = false;
  unsigned busy_ticks = 0;
  double longest_tick = 0;
  JSContext *ctx = ogm_rt_ctx(rt);
  JSValue global = JS_GetGlobalObject(ctx);
  for (uint32_t tick = 0; !status && !completed && tick < 500; tick++) {
    double started = ogm_monotonic_ms();
    status = ogm_run_tick(rt, tick);
    double elapsed = ogm_monotonic_ms() - started;
    completed = ogm_rt_exit_requested(rt, NULL);
    JSValue flag = JS_GetPropertyStr(ctx, global, "workerBusy");
    busy = JS_IsBool(flag) && JS_ToBool(ctx, flag);
    JS_FreeValue(ctx, flag);
    if (busy && !completed) {
      busy_ticks++;
      if (elapsed > longest_tick)
        longest_tick = elapsed;
    }
    struct timespec delay = {.tv_nsec = 5000000};
    while (nanosleep(&delay, &delay) < 0 && errno == EINTR) {
    }
  }
  JS_FreeValue(ctx, global);
  ogm_rt_free(rt);
  printf("worker-latency: %u busy ticks, longest tick %.3f ms\n", busy_ticks,
         longest_tick);
  if (status || !completed || busy_ticks < 10)
    return 1;
#if defined(__x86_64__)
  if (longest_tick >= 1.0)
    return 1;
#endif
  return 0;
}
