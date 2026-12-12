#include "present_internal.h"

#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int present_rotation(int default_rotation) {
  const char *rotate = getenv("OGM_ROTATE");
  if (rotate && strcmp(rotate, "0") == 0)
    return 0;
  if (rotate && strcmp(rotate, "180") == 0)
    return 1;
  return default_rotation;
}

ogm_present *present_open(const char *kind) {
  if (kind && strcmp(kind, "sdl2") == 0) {
    ogm_present *present = present_sdl2_open();
    if (present)
      return present;
    kind = "fbdev";
  }
  if (kind && strcmp(kind, "fbdev") == 0) {
    ogm_present *present = present_fbdev_open();
    if (present)
      return present;
    fprintf(stderr, "present: fbdev unavailable (%s), using none\n",
            strerror(errno));
    kind = "none";
  }
  if (kind && strcmp(kind, "none") == 0)
    return present_none_open();
  errno = EINVAL;
  return NULL;
}

void present_info(const ogm_present *present, int *w, int *h, int *rotate180) {
  *w = present->w;
  *h = present->h;
  *rotate180 = present->rotate180;
}

int present_frame(ogm_present *present, const uint16_t *rgb565_device_frame) {
  return present->frame ? present->frame(present, rgb565_device_frame) : 0;
}

void present_close(ogm_present *present) {
  if (!present)
    return;
  if (present->close)
    present->close(present);
  free(present);
}
