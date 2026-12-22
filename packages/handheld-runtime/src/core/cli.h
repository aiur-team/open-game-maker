#ifndef OGM_CLI_H
#define OGM_CLI_H

#include "cli_game.h"
#include "ogm.h"
#include "replay.h"

typedef struct {
  uint32_t tick;
  const char *path;
} ogm_cli_dump_t;

typedef struct {
  const char *bundle;
  const char *game_dir;
  const char *host;
  const char *replay;
  const char *trace;
  const char *stats;
  const char *audio_dump;
  uint32_t ticks;
  ogm_cli_dump_t *dumps;
  size_t dump_count;
  bool state_json;
  bool explicit_size;
  bool quiet;
  bool rss;
  bool version;
  ogm_opts_t runtime;
} ogm_cli_t;

int ogm_cli_init(ogm_cli_t *cli, int argc, char **argv);
int ogm_cli_resolve(ogm_cli_t *cli, ogm_cli_game_t *game);
int ogm_cli_boot(const ogm_cli_t *cli, ogm_rt_t *rt, const char *entry,
                 ogm_replay_t *replay);

#endif
