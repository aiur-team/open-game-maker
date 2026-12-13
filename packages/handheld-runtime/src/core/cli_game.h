#ifndef OGM_CLI_GAME_H
#define OGM_CLI_GAME_H

#include <stdbool.h>

typedef struct {
  char *dir;
  char *entry;
  int w;
  int h;
} ogm_cli_game_t;

int ogm_cli_game_resolve(ogm_cli_game_t *game, const char *dir,
                         const char *bundle, bool explicit_size);
void ogm_cli_game_free(ogm_cli_game_t *game);

#endif
