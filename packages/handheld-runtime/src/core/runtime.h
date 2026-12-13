#ifndef OGM_CORE_RUNTIME_H
#define OGM_CORE_RUNTIME_H

#include "ogm.h"
#include "quickjs.h"

typedef struct ogm_rejection {
  struct ogm_rejection *next;
  JSValue promise;
  JSValue reason;
} ogm_rejection_t;

typedef struct {
  void (*fn)(void *user, uint32_t tick);
  void *user;
} ogm_tick_hook_t;

struct ogm_rt {
  JSRuntime *js;
  JSContext *ctx;
  JSValue api;
  JSValue run_frame;
  JSValue state_json;
  JSValue on_player_rejection;
  JSValue before_player_exit;
  JSValue oom_message;
  JSValue internal_error_name;
  JSValue syntax_error_name;
  ogm_rejection_t *rejections;
  ogm_fb_t fb;
  ogm_fb_t player_overlay;
  uint32_t target_fps;
  uint64_t work_units;
  size_t mem_kb;
  size_t heap_bytes;
  size_t peak_heap_bytes;
  JSClassID image_class;
  size_t image_bytes;
  size_t image_limit;
  bool alloc_failed;
  bool rejection_alloc_failed;
  uint32_t seed;
  uint32_t pad;
  uint32_t tick;
  double now_ms;
  double wall_origin_ms;
  double epoch_ms;
  char *bundle_dir;
  int bundle_fd;
  struct ogm_worker *worker;
  uint64_t worker_generation;
  bool worker_sync;
  bool bundle_dir_fixed;
  bool real_time;
  bool test_api;
  bool pad_replay;
  struct ogm_input *input;
  struct ogm_audio_out *audio_out;
  unsigned audio_sample_rate;
  double battery_until;
  int battery_percent;
  bool battery_charging;
  bool measuring_work;
  bool exit_requested;
  int exit_code;
  int binding_status;
  ogm_tick_hook_t *hooks;
  size_t hook_count;
};

extern const JSMallocFunctions ogm_heap_allocator;

int ogm_install_bindings(ogm_rt_t *rt, const ogm_opts_t *opts);
int ogm_install_player(JSContext *ctx, JSValueConst api);
int ogm_player_finish(ogm_rt_t *rt);
int ogm_set_js_prop(JSContext *ctx, JSValueConst obj, const char *name,
                    JSValue value);
double ogm_monotonic_ms(void);
void ogm_track_rejection(JSContext *ctx, JSValueConst promise,
                         JSValueConst reason, bool handled, void *opaque);
int ogm_drain_jobs(ogm_rt_t *rt);
int ogm_oom(ogm_rt_t *rt, bool startup);
int ogm_report_exception(ogm_rt_t *rt);
int ogm_report_error(ogm_rt_t *rt, JSValueConst error);
bool ogm_error_is_oom(ogm_rt_t *rt, JSValueConst error);
bool ogm_init_error_strings(ogm_rt_t *rt);
void ogm_free_error_strings(ogm_rt_t *rt);
bool ogm_error_is(ogm_rt_t *rt, JSValueConst error, const char *property,
                  JSValueConst expected);

int ogm_set_bundle_dir(ogm_rt_t *rt, const char *path);
int ogm_read_source(ogm_rt_t *rt, const char *path, char **source,
                    size_t *length);
// The caller validates a bundle-relative path with no parent segments.
JSValue ogm_read_bundle_asset(JSContext *ctx, const char *path);
JSValue ogm_read_asset(JSContext *ctx, JSValueConst this_val, int argc,
                       JSValueConst *argv);
JSValue ogm_decode_text(JSContext *ctx, JSValueConst this_val, int argc,
                        JSValueConst *argv);

#endif
