#ifndef OGM_CORE_OGM_H
#define OGM_CORE_OGM_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>

#include "fb.h"

#define OGM_VERSION "0.1.0"

typedef struct JSContext JSContext;
typedef struct ogm_rt ogm_rt_t;
// Signed 16-bit interleaved stereo. The block is valid only during the call.
typedef void (*ogm_audio_sink_fn)(void *user, const int16_t *pcm, int frames);

enum { OGM_OK = 0, OGM_ERROR = 1, OGM_UNCAUGHT = 2, OGM_OOM = 3 };

typedef struct {
  int w;
  int h;
  uint32_t seed;
  const char *pad_id;
  const char *bundle_dir;
  const char *entry;
  bool test_api;
  bool real_time;
  int *startup_status;
  bool worker_sync;
  uint32_t audio_hz; // 0 selects the default handheld rate.
  ogm_audio_sink_fn audio_sink;
  void *audio_user;
} ogm_opts_t;

// A binding runs immediately after registration. Return -1 with a pending JS
// exception on failure.
typedef int (*ogm_bind_fn)(ogm_rt_t *rt);

ogm_rt_t *ogm_rt_new(const ogm_opts_t *opts);
void ogm_rt_free(ogm_rt_t *rt);
int ogm_rt_eval_bundle(ogm_rt_t *rt, const char *path);
int ogm_rt_eval_host(ogm_rt_t *rt, const char *path);
int ogm_rt_load_replay_record(ogm_rt_t *rt, const char *path);
int ogm_run_tick(ogm_rt_t *rt, uint32_t tick);
ogm_fb_t *ogm_rt_fb(ogm_rt_t *rt);
JSContext *ogm_rt_ctx(ogm_rt_t *rt);
void ogm_rt_set_pad(ogm_rt_t *rt, uint32_t mask);
uint64_t ogm_rt_work_units(const ogm_rt_t *rt);
size_t ogm_rt_heap_bytes(const ogm_rt_t *rt);
size_t ogm_rt_peak_heap_bytes(const ogm_rt_t *rt);
bool ogm_rt_exit_requested(const ogm_rt_t *rt, int *code);
int ogm_rt_get_state_json(ogm_rt_t *rt, uint32_t tick, bool trace,
                          const char **json);
void ogm_rt_free_state_json(ogm_rt_t *rt, const char *json);
void ogm_rt_add_module(ogm_rt_t *rt, ogm_bind_fn bind);
void ogm_rt_on_tick(ogm_rt_t *rt, void (*fn)(void *user, uint32_t tick),
                    void *user);
const char *ogm_rt_bundle_dir(const ogm_rt_t *rt);
const char *ogm_rt_version(void);

#endif
