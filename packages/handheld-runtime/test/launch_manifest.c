#include <stdio.h>

#include "cli_game.h"

static int check_size(const char *dir, bool explicit_size, int w, int h) {
  ogm_cli_game_t game = {.w = explicit_size ? w : 320,
                        .h = explicit_size ? h : 240};
  int status = ogm_cli_game_resolve(&game, dir, NULL, explicit_size);
  if (status == 0 && (game.w != w || game.h != h)) {
    fprintf(stderr, "launch-manifest: expected %dx%d, got %dx%d\n", w, h,
            game.w, game.h);
    status = 1;
  }
  ogm_cli_game_free(&game);
  return status;
}

int main(int argc, char **argv) {
  if (argc != 2)
    return 1;
  return check_size(argv[1], false, 752, 560) ||
         check_size(argv[1], true, 4, 3);
}
