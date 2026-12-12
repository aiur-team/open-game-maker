#define _POSIX_C_SOURCE 200809L

#include "audio_out.h"
#include "cli_game.h"
#include "cli_present.h"
#include "input.h"
#include "pak.h"
#include "replay.h"
#include "runtime.h"

#include <errno.h>
#include <inttypes.h>
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

typedef struct {
  uint32_t tick;
  const char *path;
  bool screen;
} dump_t;

typedef struct {
  const char *bundle;
  const char *game_dir;
  const char *host;
  const char *replay;
  const char *presenter;
  const char *input;
  const char *input_replay;
  const char *trace;
  const char *stats;
  uint32_t ticks;
  dump_t *dumps;
  size_t dump_count;
  int screen_w;
  int screen_h;
  bool rotate180;
  bool state_json;
  bool explicit_size;
  bool player;
  bool quiet;
  bool version;
  ogm_opts_t runtime;
} cli_t;

typedef struct {
  uint32_t ticks;
  uint64_t boot;
  uint64_t work;
  uint64_t max_per60;
  size_t peak_heap;
  const char *outcome;
} stats_t;

static void usage(void) {
  fputs("usage: ogmrt <bundle.js> | --game <dir> [options]\n"
        "  --host <host.js>  --replay <r.bin|record.json>  --ticks <N>\n"
        "  --dump <T>:<path.png|.ppm>  --state-json  --trace <file.jsonl>  "
        "--stats-json <file>\n"
        "  --dump-screen <T>:<path.png|.ppm>  --screen 640x480|752x560  --rotate180\n"
        "  --logical <W>x<H>  --player  --seed <u32>  --pad-id <profile>\n"
        "  --presenter fbdev|sdl2|none  --input <device>  --input-replay <file>\n"
        "  --test-api  --real-time  --worker-sync  --quiet  --version\n",
        stderr);
}

static bool suffix(const char *path, const char *ending) {
  size_t length = strlen(path);
  size_t end = strlen(ending);
  return length >= end && !strcmp(path + length - end, ending);
}

static bool parse_uint(const char *value, char delimiter, const char **next,
                       uint32_t *result) {
  uint32_t number = 0;
  const char *pos = value;
  while (*pos >= '0' && *pos <= '9') {
    unsigned digit = (unsigned)(*pos - '0');
    if (number > (UINT32_MAX - digit) / 10)
      return false;
    number = number * 10 + digit;
    pos++;
  }
  if (pos == value || *pos != delimiter)
    return false;
  *result = number;
  if (next)
    *next = pos + 1;
  return true;
}

static bool parse_logical(cli_t *cli, const char *value) {
  uint32_t w, h;
  const char *height;
  if (!parse_uint(value, 'x', &height, &w) ||
      !parse_uint(height, '\0', NULL, &h) || w > INT_MAX || h > INT_MAX ||
      !ogm_fb_valid_size((int)w, (int)h))
    return false;
  cli->runtime.w = (int)w;
  cli->runtime.h = (int)h;
  cli->explicit_size = true;
  return true;
}

static bool parse_dump(cli_t *cli, const char *value, bool screen) {
  dump_t dump = {.screen = screen};
  if (!parse_uint(value, ':', &dump.path, &dump.tick) ||
      (!suffix(dump.path, ".png") && !suffix(dump.path, ".ppm")))
    return false;
  cli->dumps[cli->dump_count++] = dump;
  return true;
}

static bool parse_screen(cli_t *cli, const char *value) {
  if (!strcmp(value, "640x480")) {
    cli->screen_w = 640;
    cli->screen_h = 480;
  } else if (!strcmp(value, "752x560")) {
    cli->screen_w = 752;
    cli->screen_h = 560;
  } else {
    return false;
  }
  return true;
}

static const char *parse_args(cli_t *cli, int argc, char **argv) {
  const struct {
    const char *name;
    bool *value;
  } switches[] = {
      {"--state-json", &cli->state_json},
      {"--quiet", &cli->quiet},
      {"--test-api", &cli->runtime.test_api},
      {"--real-time", &cli->runtime.real_time},
      {"--rotate180", &cli->rotate180},
      {"--worker-sync", &cli->runtime.worker_sync},
      {"--version", &cli->version},
      {"--player", &cli->player},
  };
  const struct {
    const char *name;
    const char **value;
  } paths[] = {
      {"--game", &cli->game_dir},    {"--host", &cli->host},
      {"--replay", &cli->replay},    {"--trace", &cli->trace},
      {"--presenter", &cli->presenter}, {"--input", &cli->input},
      {"--input-replay", &cli->input_replay},
      {"--stats-json", &cli->stats}, {"--pad-id", &cli->runtime.pad_id},
  };
  for (int arg = 1; arg < argc; arg++) {
    const char *flag = argv[arg];
    if (*flag != '-') {
      if (cli->bundle)
        return flag;
      cli->bundle = flag;
      continue;
    }
    size_t index = 0;
    while (index < sizeof(switches) / sizeof(*switches) &&
           strcmp(flag, switches[index].name))
      index++;
    if (index < sizeof(switches) / sizeof(*switches)) {
      *switches[index].value = true;
      continue;
    }
    if (arg + 1 == argc || !argv[arg + 1][0] ||
        !strncmp(argv[arg + 1], "--", 2))
      return flag;
    const char *value = argv[++arg];
    index = 0;
    while (index < sizeof(paths) / sizeof(*paths) &&
           strcmp(flag, paths[index].name))
      index++;
    if (index < sizeof(paths) / sizeof(*paths)) {
      *paths[index].value = value;
    } else if (!strcmp(flag, "--logical") && parse_logical(cli, value)) {
      continue;
    } else if ((!strcmp(flag, "--dump") || !strcmp(flag, "--dump-screen")) &&
               parse_dump(cli, value, !strcmp(flag, "--dump-screen"))) {
      continue;
    } else if (!strcmp(flag, "--screen") && parse_screen(cli, value)) {
      continue;
    } else if (!strcmp(flag, "--ticks") &&
               parse_uint(value, '\0', NULL, &cli->ticks)) {
      continue;
    } else if (!strcmp(flag, "--seed") &&
               parse_uint(value, '\0', NULL, &cli->runtime.seed)) {
      continue;
    } else {
      return flag;
    }
  }
  if (cli->version)
    return argc == 2 ? NULL : "--version";
  if ((cli->bundle != NULL) == (cli->game_dir != NULL))
    return "specify a bundle path or --game";
  if (cli->player && (cli->game_dir || cli->host))
    return "--player requires a standalone Player bundle";
  if (!cli->presenter)
    cli->presenter = getenv("OGM_PRESENTER");
  if (!cli->presenter || !*cli->presenter)
    cli->presenter = "none";
  if (strcmp(cli->presenter, "none") && strcmp(cli->presenter, "fbdev") &&
      strcmp(cli->presenter, "sdl2"))
    return "--presenter must be fbdev, sdl2 or none";
  if (cli->input && cli->input_replay)
    return "specify --input or --input-replay";
  uint32_t limit = cli->ticks ? cli->ticks : UINT32_MAX;
  for (size_t i = 0; i < cli->dump_count; i++) {
    if (cli->dumps[i].tick >= limit)
      return "--dump tick outside run";
  }
  return NULL;
}

static int compare_dumps(const void *a, const void *b) {
  const dump_t *left = a;
  const dump_t *right = b;
  return (left->tick > right->tick) - (left->tick < right->tick);
}

static int write_stats(const cli_t *cli, const stats_t *stats) {
  if (!cli->stats)
    return 0;
  FILE *file = fopen(cli->stats, "w");
  if (!file) {
    perror(cli->stats);
    return 1;
  }
  bool ok = fprintf(file,
                    "{\"ticks\":%" PRIu32 ",\"workUnits\":%" PRIu64
                    ",\"bootWorkUnits\":%" PRIu64 ",\"maxWuPer60\":%" PRIu64
                    ",\"peakHeapBytes\":%zu,\"exit\":\"%s\"}\n",
                    stats->ticks, stats->work, stats->boot, stats->max_per60,
                    stats->peak_heap, stats->outcome) >= 0;
  if (fclose(file) != 0)
    ok = false;
  if (!ok)
    fprintf(stderr, "ogmrt: could not write stats: %s\n", cli->stats);
  return ok ? 0 : 1;
}

static bool pace_tick(const struct timespec *start, uint32_t tick, uint32_t fps) {
  const uint64_t ns_per_sec = UINT64_C(1000000000);
  uint64_t ns = tick * ns_per_sec / fps + (uint64_t)start->tv_nsec;
  struct timespec deadline = {start->tv_sec + (time_t)(ns / ns_per_sec),
                              (long)(ns % ns_per_sec)};
  int status;
  do {
    status = clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &deadline, NULL);
  } while (status == EINTR);
  if (status)
    fprintf(stderr, "ogmrt: tick clock: %s\n", strerror(status));
  return status == 0;
}

static int run_ticks(const cli_t *cli, stats_t *stats, ogm_rt_t *rt,
                     ogm_replay_t *replay, FILE *trace) {
  uint32_t limit = cli->ticks ? cli->ticks : UINT32_MAX;
  uint64_t last_window = 0;
  size_t next_dump = 0;
  uint32_t paced_tick = 0;
  uint32_t fps = rt->target_fps;
  struct timespec start;
  if (cli->runtime.real_time && clock_gettime(CLOCK_MONOTONIC, &start) != 0) {
    perror("ogmrt: tick clock");
    return OGM_ERROR;
  }
  for (uint32_t tick = 0; tick < limit; tick++) {
    if (ogm_rt_exit_requested(rt, NULL))
      break;
    if (cli->runtime.real_time) {
      if (fps != rt->target_fps) {
        fps = rt->target_fps;
        paced_tick = 0;
        if (clock_gettime(CLOCK_MONOTONIC, &start) != 0)
          return OGM_ERROR;
      }
      if (fps && !pace_tick(&start, paced_tick++, fps))
        return OGM_ERROR;
    }
    if (cli->replay)
      ogm_rt_set_pad(rt, ogm_replay_mask(replay, tick));
    if (ogm_input_tick(rt->input, tick) < 0)
      return OGM_ERROR;
    int status = ogm_run_tick(rt, tick);
    stats->work = ogm_rt_work_units(rt) - stats->boot;
    if (status)
      return status;
    stats->ticks = tick + 1;
    while (next_dump < cli->dump_count && cli->dumps[next_dump].tick == tick) {
      const dump_t *dump = &cli->dumps[next_dump++];
      const ogm_fb_t *fb = ogm_rt_fb(rt);
      status = dump->screen
                   ? ogm_fb_dump_screen_overlay(fb, ogm_rt_player_overlay(rt),
                                                dump->path, cli->screen_w,
                                                cli->screen_h, cli->rotate180)
                   : ogm_fb_dump(fb, dump->path);
      if (status)
        return status;
    }
    if (trace) {
      const char *json;
      status = ogm_rt_get_state_json(rt, tick, true, &json);
      stats->work = ogm_rt_work_units(rt) - stats->boot;
      if (status)
        return status;
      bool written = fprintf(trace, "%s\n", json) >= 0;
      ogm_rt_free_state_json(rt, json);
      if (!written) {
        perror("ogmrt: trace");
        return OGM_ERROR;
      }
    }
    if (stats->ticks % 60 == 0) {
      uint64_t window = stats->work - last_window;
      if (window > stats->max_per60)
        stats->max_per60 = window;
      last_window = stats->work;
      if (!cli->quiet)
        printf("perf t=%" PRIu32 " work_units=%" PRIu64 " heap_kb=%zu\n",
               stats->ticks, window, ogm_rt_heap_bytes(rt) / 1024);
    }
  }
  return 0;
}

static int run_game(const cli_t *cli, stats_t *stats, ogm_rt_t *rt,
                    const char *entry, cli_present_t *display) {
  ogm_replay_t replay = {0};
  ogm_input_t input;
  int status = ogm_input_open(&input, cli->input, cli->input_replay) < 0
                   ? OGM_ERROR
                   : OGM_OK;
  rt->audio_out =
      ogm_audio_out_open(getenv("OGM_AUDIO"), NULL, &rt->audio_sample_rate);
  rt->input = &input;
  rt->pad_replay = cli->replay != NULL;
  if (!status && cli->replay) {
    if (suffix(cli->replay, ".json"))
      status = ogm_rt_load_replay_record(rt, cli->replay);
    else
      status = ogm_replay_load(&replay, cli->replay);
  }
  if (!status && cli->host)
    status = ogm_rt_eval_host(rt, cli->host);
  // A host bootstrapping a game directory loads ogm.entry in its realm.
  if (!status && !(cli->game_dir && cli->host) &&
      !ogm_rt_exit_requested(rt, NULL))
    status = ogm_rt_eval_bundle(rt, entry);
  stats->boot = ogm_rt_work_units(rt);
  FILE *trace = NULL;
  if (!status && cli->trace) {
    trace = fopen(cli->trace, "w");
    if (!trace) {
      perror(cli->trace);
      status = 1;
    }
  }
  if (!status)
    status = cli_present_attach(display, rt, cli->presenter, cli->rotate180);
  if (!status)
    status = run_ticks(cli, stats, rt, &replay, trace);
  if (!status)
    status = ogm_player_finish(rt);
  if (trace && fclose(trace) != 0 && !status) {
    perror(cli->trace);
    status = 1;
  }
  ogm_replay_free(&replay);
  const char *state = NULL;
  if (!status && cli->state_json)
    status = ogm_rt_get_state_json(rt, stats->ticks, false, &state);
  stats->peak_heap = ogm_rt_peak_heap_bytes(rt);
  if (!status) {
    printf("summary ticks=%" PRIu32 " boot_work_units=%" PRIu64
           " work_units=%" PRIu64 " max_wu_per60=%" PRIu64
           " heap_peak_kb=%zu\n",
           stats->ticks, stats->boot, stats->work, stats->max_per60,
           stats->peak_heap / 1024);
    if (state) {
      printf("state %s\n", state);
      ogm_rt_free_state_json(rt, state);
    }
  }
  if (!status && ogm_rt_exit_requested(rt, &status))
    stats->outcome = status ? "error" : "ok";
  else
    stats->outcome = status == OGM_OOM ? "oom" : status ? "error" : "ok";
  ogm_input_close(&input);
  rt->input = NULL;
  return status;
}

int main(int argc, char **argv) {
  if (argc > 1 && !strcmp(argv[1], "--tool"))
    return ogm_tool(argc, argv);
  cli_t cli = {
      .ticks = 600,
      .screen_w = 640,
      .screen_h = 480,
      .runtime = {.w = 320, .h = 240, .seed = 1, .pad_id = "generic-standard"}};
  cli.dumps = calloc((size_t)argc, sizeof(*cli.dumps));
  if (!cli.dumps) {
    fputs("ogmrt: could not allocate CLI arguments\n", stderr);
    return 1;
  }
  const char *error = parse_args(&cli, argc, argv);
  if (error) {
    fprintf(stderr, "ogmrt: invalid arguments: %s\n", error);
    usage();
    free(cli.dumps);
    return 1;
  }
  puts(ogm_rt_version());
  if (cli.version) {
    free(cli.dumps);
    return 0;
  }

  stats_t stats = {.outcome = "error"};
  ogm_cli_game_t game = {.w = cli.runtime.w, .h = cli.runtime.h};
  int status =
      ogm_cli_game_resolve(&game, cli.game_dir, cli.bundle, cli.explicit_size);
  cli_present_t display = {0};
  if (!status && cli.player && !cli.explicit_size) {
    status = cli_present_open(&display, cli.presenter, cli.rotate180);
    // Fill both supported panels at the same integer scale, including replays.
    if ((!display.w && cli.screen_w == 752) ||
        (display.w == 752 && display.h == 560)) {
      game.w = 376;
      game.h = 280;
    }
  }
  if (!status) {
    cli.runtime.bundle_dir = game.dir;
    if (cli.game_dir) {
      size_t root_length = strlen(game.dir);
      cli.runtime.entry = game.entry + root_length + (root_length != 1);
    }
    cli.runtime.w = game.w;
    cli.runtime.h = game.h;
    cli.runtime.startup_status = &status;
    qsort(cli.dumps, cli.dump_count, sizeof(*cli.dumps), compare_dumps);
    ogm_rt_t *rt = ogm_rt_new(&cli.runtime);
    if (rt) {
      status = run_game(&cli, &stats, rt, game.entry, &display);
      ogm_rt_free(rt);
    } else {
      stats.outcome = status == OGM_OOM ? "oom" : "error";
    }
  }
  cli_present_close(&display);
  ogm_cli_game_free(&game);
  free(cli.dumps);
  if (fflush(stdout) != 0 && !status) {
    perror("ogmrt: stdout");
    stats.outcome = "error";
    status = 1;
  }
  int stats_status = write_stats(&cli, &stats);
  return status ? status : stats_status;
}
