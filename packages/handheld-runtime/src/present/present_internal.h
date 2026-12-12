#ifndef OGM_PRESENT_INTERNAL_H
#define OGM_PRESENT_INTERNAL_H

#include "present.h"

struct ogm_present {
  int w, h, rotate180;
  int (*frame)(ogm_present *, const uint16_t *);
  void (*close)(ogm_present *);
};

int present_rotation(int default_rotation);
ogm_present *present_none_open(void);
ogm_present *present_fbdev_open(void);
ogm_present *present_sdl2_open(void);

#ifdef OGM_TEST_FB
/* Consumes the fd even if opening the presenter fails. */
ogm_present *
present_fbdev_open_for_test(int fd, int (*control)(int, unsigned long, void *));
#endif

#endif
