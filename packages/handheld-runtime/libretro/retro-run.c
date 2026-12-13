#include <dlfcn.h>
#include <errno.h>
#include <limits.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <libretro.h>

#include "fb.h"
#include "joypad.h"
#include "ogm.h"
#include "replay.h"

typedef struct {
  unsigned (*api_version)(void);
  void (*set_environment)(retro_environment_t);
  void (*set_video_refresh)(retro_video_refresh_t);
  void (*set_audio_sample)(retro_audio_sample_t);
  void (*set_audio_sample_batch)(retro_audio_sample_batch_t);
  void (*set_input_poll)(retro_input_poll_t);
  void (*set_input_state)(retro_input_state_t);
  void (*init)(void);
  bool (*load_game)(const struct retro_game_info *);
  void (*run)(void);
  void (*unload_game)(void);
  void (*deinit)(void);
} core_t;

typedef struct {
  const char *replay_path;
  const char *dump_path;
  uint32_t ticks;
  uint32_t dump_tick;
} options_t;

static struct {
  uint32_t tick;
  uint32_t mask;
  uint32_t dump_tick;
  bool stopped;
  bool failed;
  bool presented;
  ogm_fb_t selected;
} run;

static bool load_api(void *library, core_t *core) {
  /* POSIX dlsym returns function pointers encoded as void pointers. */
  _Static_assert(sizeof(void *) == sizeof(core->init), "Unsupported loader ABI");
#define LOAD(member)                                                          \
  do {                                                                        \
    void *symbol = dlsym(library, "retro_" #member);                            \
    if (!symbol) {                                                            \
      fprintf(stderr, "ogm-retro-run: missing retro_%s\n", #member);            \
      return false;                                                           \
    }                                                                         \
    memcpy(&core->member, &symbol, sizeof(core->member));                       \
  } while (0)
  LOAD(api_version);
  LOAD(set_environment);
  LOAD(set_video_refresh);
  LOAD(set_audio_sample);
  LOAD(set_audio_sample_batch);
  LOAD(set_input_poll);
  LOAD(set_input_state);
  LOAD(init);
  LOAD(load_game);
  LOAD(run);
  LOAD(unload_game);
  LOAD(deinit);
#undef LOAD
  return true;
}

static void RETRO_CALLCONV core_log(enum retro_log_level level,
                                   const char *format, ...) {
  if (level == RETRO_LOG_ERROR)
    run.failed = true;
  va_list args;
  va_start(args, format);
  vfprintf(stderr, format, args);
  va_end(args);
}

static bool environment(unsigned command, void *data) {
  switch (command) {
  case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT:
    return *(const enum retro_pixel_format *)data == RETRO_PIXEL_FORMAT_XRGB8888;
  case RETRO_ENVIRONMENT_GET_LOG_INTERFACE:
    ((struct retro_log_callback *)data)->log = core_log;
    return true;
  case RETRO_ENVIRONMENT_SHUTDOWN:
    run.stopped = true;
    return true;
  default:
    return false;
  }
}

static void video(const void *data, unsigned width, unsigned height,
                  size_t pitch) {
  if (run.presented || !data || width > INT_MAX || height > INT_MAX ||
      !ogm_fb_valid_size((int)width, (int)height)) {
    run.failed = true;
    return;
  }
  size_t row_bytes = (size_t)width * sizeof(uint32_t);
  if (pitch < row_bytes || pitch > SIZE_MAX / height) {
    run.failed = true;
    return;
  }
  run.presented = true;
  if (run.tick != run.dump_tick)
    return;
  if (ogm_fb_init(&run.selected, (int)width, (int)height) != OGM_OK) {
    run.failed = true;
    return;
  }
  const unsigned char *rows = data;
  for (size_t row = 0; row < height; row++)
    memcpy(run.selected.px + row * width, rows + row * pitch, row_bytes);
}

static void poll(void) {}

static int16_t input(unsigned port, unsigned device, unsigned index,
                     unsigned button) {
  if (port != 0 || device != RETRO_DEVICE_JOYPAD || index != 0)
    return 0;
  for (unsigned bit = 0; bit < OGM_RETRO_BUTTON_COUNT; bit++) {
    if (button == ogm_retro_standard_buttons[bit])
      return (int16_t)((run.mask >> bit) & UINT32_C(1));
  }
  return 0;
}

static void audio_sample(int16_t left, int16_t right) {
  (void)left;
  (void)right;
}

static size_t audio_batch(const int16_t *data, size_t frames) {
  (void)data;
  return frames;
}

static bool parse_tick(const char *text, uint32_t *tick, char **end) {
  if (text[0] < '0' || text[0] > '9')
    return false;
  errno = 0;
  unsigned long number = strtoul(text, end, 10);
  if (errno || number > UINT32_MAX)
    return false;
  *tick = (uint32_t)number;
  return true;
}

static bool parse_options(options_t *options, int argc, char **argv) {
  if (argc < 3 || (argc - 3) % 2 != 0)
    return false;
  char *end;
  for (int i = 3; i < argc; i += 2) {
    const char *flag = argv[i];
    const char *value = argv[i + 1];
    if (!strcmp(flag, "--replay") && !options->replay_path && value[0])
      options->replay_path = value;
    else if (!strcmp(flag, "--ticks") && !options->ticks &&
             parse_tick(value, &options->ticks, &end) && !*end) {
      if (options->ticks == 0)
        return false;
    } else if (!strcmp(flag, "--dump") && !options->dump_path &&
               parse_tick(value, &options->dump_tick, &end) && end[0] == ':' &&
               end[1]) {
      options->dump_path = end + 1;
    } else {
      return false;
    }
  }
  return options->dump_path && options->dump_tick < options->ticks;
}

int main(int argc, char **argv) {
  options_t options = {0};
  if (!parse_options(&options, argc, argv)) {
    fprintf(stderr,
            "usage: ogm-retro-run CORE.so GAME.js [--replay REPLAY.ogmr] "
            "--ticks N --dump TICK:FRAME.png\n");
    return OGM_ERROR;
  }
  void *library = dlopen(argv[1], RTLD_NOW | RTLD_LOCAL);
  if (!library) {
    fprintf(stderr, "ogm-retro-run: %s\n", dlerror());
    return OGM_ERROR;
  }
  core_t core = {0};
  int status = OGM_ERROR;
  ogm_replay_t replay = {0};
  if (!load_api(library, &core) || core.api_version() != RETRO_API_VERSION)
    goto finish;
  if (options.replay_path &&
      ogm_replay_load(&replay, options.replay_path) != OGM_OK)
    goto finish;

  core.set_environment(environment);
  core.set_input_poll(poll);
  core.set_input_state(input);
  core.set_video_refresh(video);
  core.set_audio_sample(audio_sample);
  core.set_audio_sample_batch(audio_batch);
  core.init();
  struct retro_game_info game = {.path = argv[2]};
  if (core.load_game(&game)) {
    run.dump_tick = options.dump_tick;
    for (run.tick = 0; run.tick < options.ticks && !run.stopped && !run.failed;
         run.tick++) {
      run.mask = ogm_replay_mask(&replay, run.tick);
      if (run.mask >> OGM_RETRO_BUTTON_COUNT) {
        fprintf(stderr, "ogm-retro-run: replay uses a button outside RetroPad\n");
        run.failed = true;
        break;
      }
      run.presented = false;
      core.run();
      if (!run.presented)
        run.failed = true;
    }
    if (!run.failed && run.tick == options.ticks && run.selected.px)
      status = ogm_fb_dump(&run.selected, options.dump_path);
    core.unload_game();
  }
  core.deinit();
finish:
  if (status != OGM_OK)
    fprintf(stderr, "ogm-retro-run: could not complete the requested capture\n");
  ogm_fb_free(&run.selected);
  ogm_replay_free(&replay);
  dlclose(library);
  return status;
}
