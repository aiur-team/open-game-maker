#include <libretro.h>

#include "cli_game.h"
#include "joypad.h"
#include "ogm.h"

#ifndef OGM_LIBRETRO_TEST_API
#define OGM_LIBRETRO_TEST_API 0
#endif

enum { FRAME_WIDTH = 640, FRAME_HEIGHT = 480, TICK_HZ = 60 };

static retro_environment_t environment;
static retro_video_refresh_t video_refresh;
static retro_input_poll_t input_poll;
static retro_input_state_t input_state;
static retro_log_printf_t retro_log;

static ogm_rt_t *runtime;
static ogm_cli_game_t content;
static uint32_t tick;
static bool running;
static bool controller_enabled = true;

static ogm_rt_t *boot_game(const ogm_cli_game_t *game) {
  ogm_opts_t options = {.w = FRAME_WIDTH,
                        .h = FRAME_HEIGHT,
                        .seed = 1,
                        .pad_id = "generic-standard",
                        .bundle_dir = game->dir,
                        .test_api = OGM_LIBRETRO_TEST_API};
  ogm_rt_t *candidate = ogm_rt_new(&options);
  if (candidate && ogm_rt_eval_bundle(candidate, game->entry) != OGM_OK) {
    ogm_rt_free(candidate);
    return NULL;
  }
  return candidate;
}

static void stop_game(int status) {
  running = false;
  if (status != OGM_OK && retro_log)
    retro_log(RETRO_LOG_ERROR, "OGM Player stopped with error %d\n", status);
  if (environment)
    environment(RETRO_ENVIRONMENT_SHUTDOWN, NULL);
}

void retro_set_environment(retro_environment_t callback) {
  environment = callback;
  retro_log = NULL;
  struct retro_log_callback logger = {0};
  if (environment && environment(RETRO_ENVIRONMENT_GET_LOG_INTERFACE, &logger))
    retro_log = logger.log;
}

void retro_set_video_refresh(retro_video_refresh_t callback) {
  video_refresh = callback;
}

void retro_set_input_poll(retro_input_poll_t callback) {
  input_poll = callback;
}

void retro_set_input_state(retro_input_state_t callback) {
  input_state = callback;
}

/* The independent handheld audio adapter is not part of HX-45. */
void retro_set_audio_sample(retro_audio_sample_t callback) { (void)callback; }
void retro_set_audio_sample_batch(retro_audio_sample_batch_t callback) {
  (void)callback;
}

unsigned retro_api_version(void) { return RETRO_API_VERSION; }
unsigned retro_get_region(void) { return RETRO_REGION_NTSC; }
void retro_init(void) {}
void retro_deinit(void) { retro_unload_game(); }

void retro_get_system_info(struct retro_system_info *info) {
  *info = (struct retro_system_info){.library_name = "OGM Player",
                                     .library_version = OGM_VERSION,
                                     .valid_extensions = "js|mjs",
                                     .need_fullpath = true};
}

void retro_get_system_av_info(struct retro_system_av_info *info) {
  *info = (struct retro_system_av_info){
      .geometry = {.base_width = FRAME_WIDTH,
                   .base_height = FRAME_HEIGHT,
                   .max_width = FRAME_WIDTH,
                   .max_height = FRAME_HEIGHT,
                   .aspect_ratio = (float)FRAME_WIDTH / FRAME_HEIGHT},
      .timing = {.fps = TICK_HZ, .sample_rate = 48000}};
}

void retro_set_controller_port_device(unsigned port, unsigned device) {
  if (port == 0)
    controller_enabled = (device & RETRO_DEVICE_MASK) == RETRO_DEVICE_JOYPAD;
}

bool retro_load_game(const struct retro_game_info *game) {
  if (!game || !game->path || !game->path[0] || !environment)
    return false;
  enum retro_pixel_format pixel_format = RETRO_PIXEL_FORMAT_XRGB8888;
  if (!environment(RETRO_ENVIRONMENT_SET_PIXEL_FORMAT, &pixel_format))
    return false;

  ogm_cli_game_t candidate = {0};
  if (ogm_cli_game_resolve(&candidate, NULL, game->path, true) != OGM_OK) {
    ogm_cli_game_free(&candidate);
    return false;
  }
  ogm_rt_t *next = boot_game(&candidate);
  if (!next) {
    ogm_cli_game_free(&candidate);
    return false;
  }
  retro_unload_game();
  content = candidate;
  runtime = next;
  tick = 0;
  running = true;
  return true;
}

bool retro_load_game_special(unsigned type, const struct retro_game_info *games,
                             size_t count) {
  (void)type;
  (void)games;
  (void)count;
  return false;
}

void retro_unload_game(void) {
  if (runtime)
    ogm_rt_free(runtime);
  ogm_cli_game_free(&content);
  content = (ogm_cli_game_t){0};
  runtime = NULL;
  running = false;
}

void retro_reset(void) {
  if (!runtime)
    return;
  ogm_rt_t *next = boot_game(&content);
  if (!next) {
    stop_game(OGM_ERROR);
    return;
  }
  ogm_rt_free(runtime);
  runtime = next;
  tick = 0;
  running = true;
}

void retro_run(void) {
  if (!running)
    return;
  int status = OGM_OK;
  if (ogm_rt_exit_requested(runtime, &status)) {
    stop_game(status);
    return;
  }

  if (input_poll)
    input_poll();
  uint32_t mask = 0;
  if (input_state && controller_enabled) {
    for (unsigned bit = 0; bit < OGM_RETRO_BUTTON_COUNT; bit++) {
      if (input_state(0, RETRO_DEVICE_JOYPAD, 0, ogm_retro_standard_buttons[bit]))
        mask |= UINT32_C(1) << bit;
    }
  }
  ogm_rt_set_pad(runtime, mask);
  status = ogm_run_tick(runtime, tick);
  if (status != OGM_OK) {
    stop_game(status);
    return;
  }

  const ogm_fb_t *frame = ogm_rt_fb(runtime);
  if (video_refresh)
    video_refresh(frame->px, (unsigned)frame->w, (unsigned)frame->h,
                  (size_t)frame->w * sizeof(frame->px[0]));

  if (ogm_rt_exit_requested(runtime, &status) || tick == UINT32_MAX) {
    stop_game(status);
    return;
  }
  tick++;
}

/* HX-45 exposes the frontend ABI. It does not define a VM snapshot format. */
size_t retro_serialize_size(void) { return 0; }
bool retro_serialize(void *data, size_t size) {
  (void)data;
  (void)size;
  return false;
}
bool retro_unserialize(const void *data, size_t size) {
  (void)data;
  (void)size;
  return false;
}
void *retro_get_memory_data(unsigned id) {
  (void)id;
  return NULL;
}
size_t retro_get_memory_size(unsigned id) {
  (void)id;
  return 0;
}
void retro_cheat_reset(void) {}
void retro_cheat_set(unsigned index, bool enabled, const char *code) {
  (void)index;
  (void)enabled;
  (void)code;
}
