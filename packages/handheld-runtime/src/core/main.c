#define _POSIX_C_SOURCE 200809L

#include "cli.h"
#include "mix.h"
#include "wav.h"

#include <errno.h>
#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

typedef struct {
  uint32_t ticks;
  uint64_t boot;
  uint64_t work;
  uint64_t max_per60;
  size_t peak_heap;
  const char *outcome;
} stats_t;

static int write_stats(const ogm_cli_t *cli, const stats_t *stats) {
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

static bool pace_tick(const struct timespec *start, uint32_t tick) {
  const uint64_t ns_per_sec = UINT64_C(1000000000);
  uint64_t ns = tick * ns_per_sec / 60 + (uint64_t)start->tv_nsec;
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

static unsigned long rss_kb(void) {
  FILE *file = fopen("/proc/self/status", "r");
  if (!file)
    return 0;
  char line[128];
  unsigned long kb = 0;
  while (fgets(line, sizeof(line), file))
    if (sscanf(line, "VmRSS: %lu", &kb) == 1)
      break;
  fclose(file);
  return kb;
}

static int run_ticks(const ogm_cli_t *cli, stats_t *stats, ogm_rt_t *rt,
                     ogm_replay_t *replay, FILE *trace) {
  uint32_t limit = cli->ticks ? cli->ticks : UINT32_MAX;
  uint64_t last_window = 0;
  size_t next_dump = 0;
  struct timespec start;
  if (cli->runtime.real_time && clock_gettime(CLOCK_MONOTONIC, &start) != 0) {
    perror("ogmrt: tick clock");
    return OGM_ERROR;
  }
  for (uint32_t tick = 0; tick < limit; tick++) {
    if (ogm_rt_exit_requested(rt, NULL))
      break;
    if (cli->runtime.real_time && !pace_tick(&start, tick))
      return OGM_ERROR;
    ogm_rt_set_pad(rt, ogm_replay_mask(replay, tick));
    int status = ogm_run_tick(rt, tick);
    stats->work = ogm_rt_work_units(rt) - stats->boot;
    if (status)
      return status;
    stats->ticks = tick + 1;
    while (next_dump < cli->dump_count && cli->dumps[next_dump].tick == tick) {
      status = ogm_fb_dump(ogm_rt_fb(rt), cli->dumps[next_dump++].path);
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
      if (!cli->quiet) {
        printf("perf t=%" PRIu32 " work_units=%" PRIu64 " heap_kb=%zu",
               stats->ticks, window, ogm_rt_heap_bytes(rt) / 1024);
        if (cli->rss)
          printf(" rss_kb=%lu", rss_kb());
        putchar('\n');
      }
    }
  }
  return 0;
}

static int run_game(const ogm_cli_t *cli, stats_t *stats, ogm_rt_t *rt,
                    const char *entry) {
  ogm_replay_t replay = {0};
  int status = ogm_cli_boot(cli, rt, entry, &replay);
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
    status = run_ticks(cli, stats, rt, &replay, trace);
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
  return status;
}

int main(int argc, char **argv) {
  ogm_cli_t cli;
  int status = ogm_cli_init(&cli, argc, argv);
  if (status || cli.version) {
    free(cli.dumps);
    return status;
  }

  stats_t stats = {.outcome = "error"};
  ogm_cli_game_t game;
  status = ogm_cli_resolve(&cli, &game);
  if (!status) {
    cli.runtime.startup_status = &status;
    ogm_wav_t wav = {0};
    if (cli.audio_dump) {
      if (ogm_wav_open(&wav, cli.audio_dump, OGM_AUDIO_HZ)) {
        cli.runtime.audio_sink = ogm_wav_write;
        cli.runtime.audio_user = &wav;
      } else {
        fprintf(stderr, "ogmrt: could not open audio dump: %s\n", cli.audio_dump);
        status = OGM_ERROR;
      }
    }
    ogm_rt_t *rt = !status ? ogm_rt_new(&cli.runtime) : NULL;
    if (rt) {
      status = run_game(&cli, &stats, rt, game.entry);
      ogm_rt_free(rt);
    } else {
      stats.outcome = status == OGM_OOM ? "oom" : "error";
    }
    if (wav.file && !ogm_wav_close(&wav)) {
      fprintf(stderr, "ogmrt: could not write audio dump: %s\n", cli.audio_dump);
      if (!status) {
        stats.outcome = "error";
        status = OGM_ERROR;
      }
    }
  }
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
