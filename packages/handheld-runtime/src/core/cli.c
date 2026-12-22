#include "cli.h"

#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static void usage(void) {
  fputs("usage: ogmrt <bundle.js> | --game <dir> [options]\n"
        "  --host <host.js>  --replay <r.bin|record.json>  --ticks <N>\n"
        "  --dump <T>:<path.png|.ppm>  --state-json  --trace <file.jsonl>  "
        "--stats-json <file>\n"
        "  --audio-dump <file.wav>  --rss\n"
        "  --logical <W>x<H>  --seed <u32>  --pad-id <profile>\n"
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

static bool parse_logical(ogm_cli_t *cli, const char *value) {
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

static bool parse_dump(ogm_cli_t *cli, const char *value) {
  ogm_cli_dump_t dump;
  if (!parse_uint(value, ':', &dump.path, &dump.tick) ||
      (!suffix(dump.path, ".png") && !suffix(dump.path, ".ppm")))
    return false;
  cli->dumps[cli->dump_count++] = dump;
  return true;
}

static const char *parse_args(ogm_cli_t *cli, int argc, char **argv) {
  const struct {
    const char *name;
    bool *value;
  } switches[] = {
      {"--state-json", &cli->state_json},
      {"--quiet", &cli->quiet},
      {"--rss", &cli->rss},
      {"--test-api", &cli->runtime.test_api},
      {"--real-time", &cli->runtime.real_time},
      {"--worker-sync", &cli->runtime.worker_sync},
      {"--version", &cli->version},
  };
  const struct {
    const char *name;
    const char **value;
  } paths[] = {
      {"--game", &cli->game_dir},    {"--host", &cli->host},
      {"--replay", &cli->replay},    {"--trace", &cli->trace},
      {"--stats-json", &cli->stats}, {"--pad-id", &cli->runtime.pad_id},
      {"--audio-dump", &cli->audio_dump},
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
    } else if (!strcmp(flag, "--dump") && parse_dump(cli, value)) {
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
  uint32_t limit = cli->ticks ? cli->ticks : UINT32_MAX;
  for (size_t i = 0; i < cli->dump_count; i++) {
    if (cli->dumps[i].tick >= limit)
      return "--dump tick outside run";
  }
  return NULL;
}

static int compare_dumps(const void *a, const void *b) {
  const ogm_cli_dump_t *left = a;
  const ogm_cli_dump_t *right = b;
  return (left->tick > right->tick) - (left->tick < right->tick);
}

int ogm_cli_init(ogm_cli_t *cli, int argc, char **argv) {
  *cli = (ogm_cli_t){
      .ticks = 600,
      .runtime = {.w = 320, .h = 240, .seed = 1, .pad_id = "generic-standard"}};
  cli->dumps = calloc((size_t)argc, sizeof(*cli->dumps));
  if (!cli->dumps) {
    fputs("ogmrt: could not allocate CLI arguments\n", stderr);
    return 1;
  }
  const char *error = parse_args(cli, argc, argv);
  if (error) {
    fprintf(stderr, "ogmrt: invalid arguments: %s\n", error);
    usage();
    return 1;
  }
  puts(ogm_rt_version());
  return 0;
}

int ogm_cli_resolve(ogm_cli_t *cli, ogm_cli_game_t *game) {
  *game = (ogm_cli_game_t){.w = cli->runtime.w, .h = cli->runtime.h};
  int status =
      ogm_cli_game_resolve(game, cli->game_dir, cli->bundle, cli->explicit_size);
  if (status)
    return status;

  cli->runtime.bundle_dir = game->dir;
  if (cli->game_dir) {
    size_t root_length = strlen(game->dir);
    cli->runtime.entry = game->entry + root_length + (root_length != 1);
  }
  cli->runtime.w = game->w;
  cli->runtime.h = game->h;
  qsort(cli->dumps, cli->dump_count, sizeof(*cli->dumps), compare_dumps);
  return 0;
}

int ogm_cli_boot(const ogm_cli_t *cli, ogm_rt_t *rt, const char *entry,
                 ogm_replay_t *replay) {
  int status = 0;
  if (cli->replay) {
    if (suffix(cli->replay, ".json"))
      status = ogm_rt_load_replay_record(rt, cli->replay);
    else
      status = ogm_replay_load(replay, cli->replay);
  }
  if (!status && cli->host)
    status = ogm_rt_eval_host(rt, cli->host);
  // A host bootstrapping a game directory loads ogm.entry in its realm.
  if (!status && !(cli->game_dir && cli->host) &&
      !ogm_rt_exit_requested(rt, NULL))
    status = ogm_rt_eval_bundle(rt, entry);
  return status;
}
