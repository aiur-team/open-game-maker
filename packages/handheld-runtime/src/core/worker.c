#define _GNU_SOURCE

#include "worker.h"

#include <pthread.h>
#include <sched.h>
#include <stdatomic.h>
#include <stdlib.h>
#include <string.h>

#include "clone.h"
#include "runtime.h"

struct packet {
  uint8_t *data;
  size_t length;
};

enum worker_failure { WORKER_OK, WORKER_ERROR, WORKER_OOM };

struct ogm_worker {
  pthread_t thread;
  pthread_mutex_t lock;
  pthread_cond_t ready;
  atomic_bool stopping;
  atomic_int failure;
  bool threaded;
  bool synchronous;
  // Clone bytes are owned by the mailbox until the receiver takes them.
  // JS heap objects are always confined to the runtime's owning thread.
  struct packet inbound;
  struct packet outbound;
  char error[512];

  char *source;
  size_t source_len;
  char *path;
  ogm_rt_t vm;
  uint32_t seed;
  double epoch_ms;
  double now_ms;
  double wall_origin_ms;
};

static struct packet replace_packet(struct packet *slot, struct packet next) {
  struct packet previous = *slot;
  *slot = next;
  return previous;
}

static void worker_fail(struct ogm_worker *worker, const char *error) {
  if (atomic_load(&worker->failure) != WORKER_OK)
    return;
  snprintf(worker->error, sizeof(worker->error), "%.*s",
           (int)sizeof(worker->error) - 1, error);
  // The runtime's owning thread writes the error once, before publishing it.
  atomic_store(&worker->failure, WORKER_ERROR);
}

static void worker_fail_js(struct ogm_worker *worker, JSValue error) {
  JSContext *ctx = worker->vm.ctx;
  if (!atomic_load(&worker->stopping)) {
    if (ogm_error_is_oom(&worker->vm, error)) {
      atomic_store(&worker->failure, WORKER_OOM);
    } else {
      const char *message = JS_ToCString(ctx, error);
      worker_fail(worker, message && *message ? message : "worker exception");
      JS_FreeCString(ctx, message);
      if (JS_HasException(ctx))
        JS_FreeValue(ctx, JS_GetException(ctx));
    }
  }
  JS_FreeValue(ctx, error);
}

static JSValue throw_worker_failure(JSContext *ctx, struct ogm_worker *worker) {
  if (atomic_load(&worker->failure) == WORKER_OOM) {
    JS_ThrowOutOfMemory(ctx);
    // The host can recover from an exhausted worker heap by restarting it.
    JS_ResetUncatchableError(ctx);
    return JS_EXCEPTION;
  }
  return JS_ThrowPlainError(ctx, "ogmrt worker: %s", worker->error);
}

static int worker_interrupt(JSContext *ctx, void *opaque) {
  (void)ctx;
  struct ogm_worker *worker = opaque;
  return atomic_load(&worker->stopping);
}

static JSValue post_to_game(JSContext *ctx, JSValueConst this_val, int argc,
                            JSValueConst *argv) {
  (void)this_val;
  struct ogm_worker *worker = JS_GetContextOpaque(ctx);
  struct packet packet;
  packet.data =
      ogm_clone_write(ctx, argc ? argv[0] : JS_UNDEFINED, &packet.length);
  if (!packet.data)
    return JS_EXCEPTION;

  pthread_mutex_lock(&worker->lock);
  struct packet previous = replace_packet(&worker->outbound, packet);
  pthread_mutex_unlock(&worker->lock);
  free(previous.data);
  return JS_UNDEFINED;
}

static JSValue worker_now(JSContext *ctx, JSValueConst this_val, int argc,
                          JSValueConst *argv) {
  (void)this_val;
  (void)argc;
  (void)argv;
  struct ogm_worker *worker = JS_GetContextOpaque(ctx);
  double ms = worker->synchronous ? worker->now_ms
                                  : ogm_monotonic_ms() - worker->wall_origin_ms;
  return JS_NewFloat64(ctx, ms);
}

static JSValue worker_random(JSContext *ctx, JSValueConst this_val, int argc,
                             JSValueConst *argv) {
  (void)this_val;
  (void)argc;
  (void)argv;
  struct ogm_worker *worker = JS_GetContextOpaque(ctx);
  // Same seeded generator as the game prelude, with a separate stream.
  uint32_t seed = (worker->seed += UINT32_C(0x6d2b79f5));
  uint32_t word = (seed ^ (seed >> 15)) * (seed | 1u);
  word ^= word + (word ^ (word >> 7)) * (word | 61u);
  return JS_NewFloat64(ctx, (word ^ (word >> 14)) / 4294967296.0);
}

static int install_virtual_clock(struct ogm_worker *worker, JSValueConst global,
                                 JSValueConst now) {
  JSContext *ctx = worker->vm.ctx;
  // Preserve Date's call, constructor and static method behavior.
  static const char virtual_date[] =
      "(now, epoch) => {"
      "  const DateClass = Date;"
      "  const dateNow = () => epoch + now();"
      "  Date = new Proxy(DateClass, {"
      "    apply: () => new DateClass(dateNow()).toString(),"
      "    construct: (target, args, newTarget) =>"
      "      Reflect.construct(target, args.length ? args : [dateNow()], "
      "newTarget),"
      "    get: (target, key, receiver) => key === 'now' ? dateNow : "
      "Reflect.get(target, key, receiver),"
      "  });"
      "  DateClass.prototype.constructor = Date;"
      "}";
  JSValue setup = JS_Eval(ctx, virtual_date, sizeof(virtual_date) - 1,
                          "ogm:worker-clock", JS_EVAL_TYPE_GLOBAL);
  if (JS_IsException(setup))
    return -1;
  JSValue args[] = {now, JS_NewFloat64(ctx, worker->epoch_ms)};
  JSValue result = JS_Call(ctx, setup, JS_UNDEFINED, 2, args);
  JS_FreeValue(ctx, args[1]);
  JS_FreeValue(ctx, setup);
  if (JS_IsException(result))
    return -1;
  JS_FreeValue(ctx, result);
  JSValue math = JS_GetPropertyStr(ctx, global, "Math");
  int status =
      JS_IsException(math)
          ? -1
          : ogm_set_js_prop(ctx, math, "random",
                            JS_NewCFunction(ctx, worker_random, "random", 0));
  JS_FreeValue(ctx, math);
  return status;
}

static int install_clock(struct ogm_worker *worker, JSValueConst global) {
  JSContext *ctx = worker->vm.ctx;
  JSValue performance = JS_NewObject(ctx);
  JSValue now = JS_NewCFunction(ctx, worker_now, "now", 0);
  int status = -1;
  if (!JS_IsException(performance) && !JS_IsException(now) &&
      ogm_set_js_prop(ctx, performance, "now", JS_DupValue(ctx, now)) >= 0 &&
      ogm_set_js_prop(ctx, global, "performance",
                      JS_DupValue(ctx, performance)) >= 0)
    status =
        worker->synchronous ? install_virtual_clock(worker, global, now) : 0;
  JS_FreeValue(ctx, performance);
  JS_FreeValue(ctx, now);
  return status;
}

static int install_worker_globals(struct ogm_worker *worker) {
  JSContext *ctx = worker->vm.ctx;
  JSValue global = JS_GetGlobalObject(ctx);
  int status = ogm_install_clone(ctx) < 0 ||
                       ogm_set_js_prop(ctx, global, "self",
                                       JS_DupValue(ctx, global)) < 0 ||
                       ogm_set_js_prop(ctx, global, "onmessage", JS_NULL) < 0 ||
                       ogm_set_js_prop(ctx, global, "postMessage",
                                       JS_NewCFunction(ctx, post_to_game,
                                                       "postMessage", 1)) < 0 ||
                       install_clock(worker, global) < 0
                   ? -1
                   : 0;
  JS_FreeValue(ctx, global);
  return status;
}

static void finish_job(struct ogm_worker *worker, JSValue result) {
  JSContext *ctx = worker->vm.ctx;
  if (JS_IsException(result)) {
    worker_fail_js(worker, JS_GetException(ctx));
    return;
  }

  // The worker has no timers or I/O. Module startup and message handlers can
  // await microtasks, which must settle before we take the next input.
  while (!atomic_load(&worker->stopping)) {
    JSContext *job_ctx;
    int status = JS_ExecutePendingJob(worker->vm.js, &job_ctx);
    if (status < 0) {
      worker_fail_js(worker, JS_GetException(job_ctx));
      break;
    }
    if (status == 0) {
      JSPromiseStateEnum state = JS_PromiseState(ctx, result);
      if (state == JS_PROMISE_REJECTED)
        worker_fail_js(worker, JS_PromiseResult(ctx, result));
      else if (worker->vm.rejection_alloc_failed)
        atomic_store(&worker->failure, WORKER_OOM);
      else if (worker->vm.rejections)
        worker_fail_js(worker, JS_DupValue(ctx, worker->vm.rejections->reason));
      else if (state == JS_PROMISE_PENDING)
        worker_fail(worker, "worker job did not settle after its microtasks");
      break;
    }
  }
  JS_FreeValue(ctx, result);
}

static void worker_boot(struct ogm_worker *worker) {
  worker->wall_origin_ms = ogm_monotonic_ms();
  worker->vm.js = JS_NewRuntime2(&ogm_heap_allocator, &worker->vm);
  if (worker->vm.js) {
    JS_SetMemoryLimit(worker->vm.js, worker->vm.mem_kb * 1024u);
    JS_SetCanBlock(worker->vm.js, false);
    JS_SetInterruptHandler(worker->vm.js, worker_interrupt, worker);
    JS_SetHostPromiseRejectionTracker(worker->vm.js, ogm_track_rejection,
                                      &worker->vm);
    worker->vm.ctx = JS_NewContext(worker->vm.js);
  }
  if (!worker->vm.ctx) {
    atomic_store(&worker->failure, WORKER_OOM);
  } else if (!atomic_load(&worker->stopping)) {
    JSContext *ctx = worker->vm.ctx;
    JS_SetContextOpaque(ctx, worker);
    worker->vm.oom_message = JS_NewString(ctx, "out of memory");
    worker->vm.internal_error_name = JS_NewString(ctx, "InternalError");
    if (JS_IsException(worker->vm.oom_message) ||
        JS_IsException(worker->vm.internal_error_name))
      atomic_store(&worker->failure, WORKER_OOM);
    else if (install_worker_globals(worker) < 0)
      worker_fail_js(worker, JS_GetException(ctx));
    else
      finish_job(worker,
                 JS_Eval(ctx, worker->source, worker->source_len,
                         worker->path, JS_EVAL_TYPE_MODULE));
  }
  free(worker->source);
  worker->source = NULL;
}

static JSValue message_event(JSContext *ctx, struct packet packet) {
  JSValue data = ogm_clone_read(ctx, packet.data, packet.length);
  if (JS_IsException(data))
    return data;
  JSValue event = JS_NewObject(ctx);
  if (JS_IsException(event)) {
    JS_FreeValue(ctx, data);
    return event;
  }
  if (JS_DefinePropertyValueStr(ctx, event, "data", data, JS_PROP_C_W_E) < 0) {
    JS_FreeValue(ctx, event);
    return JS_EXCEPTION;
  }
  return event;
}

static void receive_from_game(struct ogm_worker *worker, struct packet packet) {
  JSContext *ctx = worker->vm.ctx;
  worker->vm.alloc_failed = false;
  JSValue global = JS_GetGlobalObject(ctx);
  JSValue handler = JS_GetPropertyStr(ctx, global, "onmessage");
  if (JS_IsException(handler)) {
    worker_fail_js(worker, JS_GetException(ctx));
  } else if (JS_IsFunction(ctx, handler)) {
    JSValue event = message_event(ctx, packet);
    JSValue result = JS_IsException(event)
                         ? JS_EXCEPTION
                         : JS_Call(ctx, handler, global, 1, &event);
    JS_FreeValue(ctx, event);
    // Match the browser's await when a handler returns a thenable.
    if (JS_IsObject(result)) {
      JSValue awaited = JS_NewSettledPromise(ctx, false, result);
      JS_FreeValue(ctx, result);
      result = awaited;
    }
    finish_job(worker, result);
  }
  free(packet.data);
  JS_FreeValue(ctx, handler);
  JS_FreeValue(ctx, global);
}

static void worker_free_runtime(struct ogm_worker *worker) {
  JSContext *ctx = worker->vm.ctx;
  JSRuntime *js = worker->vm.js;
  if (!js)
    return;
  JS_SetHostPromiseRejectionTracker(js, NULL, NULL);
  while (worker->vm.rejections) {
    ogm_rejection_t *item = worker->vm.rejections;
    worker->vm.rejections = item->next;
    JS_FreeValue(ctx, item->promise);
    JS_FreeValue(ctx, item->reason);
    js_free_rt(js, item);
  }
  if (ctx) {
    JS_FreeValue(ctx, worker->vm.oom_message);
    JS_FreeValue(ctx, worker->vm.internal_error_name);
    JS_FreeContext(ctx);
  }
  JS_FreeRuntime(js);
}

static void *worker_main(void *opaque) {
  struct ogm_worker *worker = opaque;
#ifdef __linux__
  cpu_set_t core;
  CPU_ZERO(&core);
  CPU_SET(1, &core);
  // A single-core device or a restricted cpuset can refuse this affinity.
  (void)pthread_setaffinity_np(pthread_self(), sizeof(core), &core);
#endif
  worker_boot(worker);

  pthread_mutex_lock(&worker->lock);
  while (atomic_load(&worker->failure) == WORKER_OK &&
         !atomic_load(&worker->stopping)) {
    if (!worker->inbound.data) {
      pthread_cond_wait(&worker->ready, &worker->lock);
      continue;
    }
    struct packet packet = replace_packet(&worker->inbound, (struct packet){0});
    pthread_mutex_unlock(&worker->lock);
    receive_from_game(worker, packet);
    pthread_mutex_lock(&worker->lock);
  }
  pthread_mutex_unlock(&worker->lock);
  worker_free_runtime(worker);
  return NULL;
}

static void free_worker(struct ogm_worker *worker) {
  atomic_store(&worker->stopping, true);
  if (worker->threaded) {
    pthread_mutex_lock(&worker->lock);
    pthread_cond_signal(&worker->ready);
    pthread_mutex_unlock(&worker->lock);
    pthread_join(worker->thread, NULL);
  } else {
    worker_free_runtime(worker);
  }
  pthread_cond_destroy(&worker->ready);
  pthread_mutex_destroy(&worker->lock);
  free(worker->inbound.data);
  free(worker->outbound.data);
  free(worker->source);
  free(worker->path);
  free(worker);
}

void ogm_worker_free(ogm_rt_t *rt) {
  if (!rt->worker)
    return;
  struct ogm_worker *worker = rt->worker;
  rt->worker = NULL;
  rt->worker_generation++;
  free_worker(worker);
}

static bool valid_module_path(const char *path) {
  if (strstr(path, "..") || strchr(path, ':') || strchr(path, '\\'))
    return false;
  for (;;) {
    const char *slash = strchr(path, '/');
    size_t length = slash ? (size_t)(slash - path) : strlen(path);
    if (!length || (length == 1 && path[0] == '.'))
      return false;
    if (!slash)
      return true;
    path = slash + 1;
  }
}

static char *read_worker_module(JSContext *ctx, struct ogm_worker *worker) {
  JSValue name = JS_NewString(ctx, worker->path);
  if (JS_IsException(name))
    return NULL;
  JSValue asset = ogm_read_asset(ctx, JS_UNDEFINED, 1, &name);
  JS_FreeValue(ctx, name);
  if (JS_IsException(asset))
    return NULL;
  if (JS_IsNull(asset)) {
    char error[sizeof(worker->error)];
    snprintf(error, sizeof(error), "worker module not found: %s", worker->path);
    worker_fail(worker, error);
    return NULL;
  }
  const uint8_t *bytes = JS_GetArrayBuffer(ctx, &worker->source_len, asset);
  char *source = NULL;
  if (bytes) {
    source = malloc(worker->source_len + 1);
    if (source) {
      memcpy(source, bytes, worker->source_len);
      source[worker->source_len] = '\0';
    } else {
      JS_ThrowOutOfMemory(ctx);
    }
  }
  JS_FreeValue(ctx, asset);
  return source;
}

static JSValue start_worker(JSContext *ctx, JSValueConst this_val, int argc,
                            JSValueConst *argv) {
  (void)this_val;
  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  if (rt->worker)
    return JS_ThrowTypeError(ctx, "ogmrt: worker is already active");
  if (!argc || !JS_IsString(argv[0]))
    return JS_ThrowTypeError(
        ctx, "ogmrt: expected a bundle-relative worker module path");
  size_t path_len;
  const char *name = JS_ToCStringLen(ctx, &path_len, argv[0]);
  if (!name)
    return JS_EXCEPTION;
  const char *relative = strncmp(name, "./", 2) == 0 ? name + 2 : name;
  if (strlen(name) != path_len || !valid_module_path(relative)) {
    JS_FreeCString(ctx, name);
    return JS_ThrowTypeError(
        ctx, "ogmrt: expected a bundle-relative worker module path");
  }
  char *path = strdup(relative);
  JS_FreeCString(ctx, name);
  if (!path)
    return JS_ThrowOutOfMemory(ctx);
  struct ogm_worker *worker = calloc(1, sizeof(*worker));
  if (!worker) {
    free(path);
    return JS_ThrowOutOfMemory(ctx);
  }

  int error = pthread_mutex_init(&worker->lock, NULL);
  if (!error) {
    error = pthread_cond_init(&worker->ready, NULL);
    if (error)
      pthread_mutex_destroy(&worker->lock);
  }
  if (error) {
    free(path);
    free(worker);
    return JS_ThrowPlainError(ctx, "ogmrt: could not initialize worker: %s",
                              strerror(error));
  }
  atomic_init(&worker->stopping, false);
  atomic_init(&worker->failure, WORKER_OK);
  worker->path = path;
  worker->vm.mem_kb = rt->mem_kb;
  worker->seed = rt->seed;
  worker->epoch_ms = rt->epoch_ms;
  worker->now_ms = rt->tick * 1000.0 / 60.0;
  worker->synchronous = rt->worker_sync;
  worker->source = read_worker_module(ctx, worker);
  if (!worker->source) {
    if (atomic_load(&worker->failure) != WORKER_OK) {
      rt->worker = worker;
      return JS_UNDEFINED;
    }
    free_worker(worker);
    return JS_EXCEPTION;
  }
  if (worker->synchronous) {
    worker_boot(worker);
  } else {
    error = pthread_create(&worker->thread, NULL, worker_main, worker);
    if (error) {
      free_worker(worker);
      return JS_ThrowPlainError(
          ctx, "ogmrt: could not start worker thread: %s", strerror(error));
    }
    worker->threaded = true;
  }
  rt->worker = worker;
  return JS_UNDEFINED;
}

static JSValue post_to_worker(JSContext *ctx, JSValueConst this_val, int argc,
                              JSValueConst *argv) {
  (void)this_val;
  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  struct ogm_worker *worker = rt->worker;
  if (!worker)
    return JS_ThrowTypeError(ctx, "ogmrt: no active worker");
  // Report background failures when the game polls the mailbox.
  if (atomic_load(&worker->failure) != WORKER_OK)
    return JS_UNDEFINED;
  uint64_t generation = rt->worker_generation;
  struct packet packet;
  packet.data =
      ogm_clone_write(ctx, argc ? argv[0] : JS_UNDEFINED, &packet.length);
  if (!packet.data)
    return JS_EXCEPTION;
  // Structured cloning invokes getters, which can terminate or replace the
  // worker before the bytes are available.
  if (generation != rt->worker_generation) {
    free(packet.data);
    return JS_ThrowTypeError(ctx,
                             "ogmrt: worker changed while cloning message");
  }
  if (atomic_load(&worker->failure) != WORKER_OK) {
    free(packet.data);
    return JS_UNDEFINED;
  }
  if (worker->synchronous) {
    worker->now_ms = rt->tick * 1000.0 / 60.0;
    receive_from_game(worker, packet);
  } else {
    pthread_mutex_lock(&worker->lock);
    packet = replace_packet(&worker->inbound, packet);
    pthread_cond_signal(&worker->ready);
    pthread_mutex_unlock(&worker->lock);
    free(packet.data);
  }
  return JS_UNDEFINED;
}

static JSValue take_message(JSContext *ctx, JSValueConst this_val, int argc,
                            JSValueConst *argv) {
  (void)this_val;
  (void)argc;
  (void)argv;
  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  struct ogm_worker *worker = rt->worker;
  if (!worker)
    return JS_UNDEFINED;

  pthread_mutex_lock(&worker->lock);
  struct packet packet = replace_packet(&worker->outbound, (struct packet){0});
  pthread_mutex_unlock(&worker->lock);
  JSValue result =
      atomic_load(&worker->failure) != WORKER_OK
          ? throw_worker_failure(ctx, worker)
          : packet.data ? message_event(ctx, packet) : JS_UNDEFINED;
  free(packet.data);
  return result;
}

static JSValue terminate_worker(JSContext *ctx, JSValueConst this_val, int argc,
                                JSValueConst *argv) {
  (void)this_val;
  (void)argc;
  (void)argv;
  ogm_worker_free(JS_GetContextOpaque(ctx));
  return JS_UNDEFINED;
}

int ogm_install_worker(ogm_rt_t *rt) {
  static const JSCFunctionListEntry methods[] = {
      JS_CFUNC_DEF("start", 1, start_worker),
      JS_CFUNC_DEF("postMessage", 1, post_to_worker),
      JS_CFUNC_DEF("takeMessage", 0, take_message),
      JS_CFUNC_DEF("terminate", 0, terminate_worker),
  };
  JSContext *ctx = rt->ctx;
  JSValue worker = JS_NewObject(ctx);
  if (JS_IsException(worker))
    return -1;
  if (JS_SetPropertyFunctionList(ctx, worker, methods,
                                 sizeof(methods) / sizeof(methods[0])) < 0) {
    JS_FreeValue(ctx, worker);
    return -1;
  }
  return ogm_set_js_prop(ctx, rt->api, "worker", worker);
}
