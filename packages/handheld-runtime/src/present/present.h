#ifndef OGM_PRESENT_H
#define OGM_PRESENT_H

#include <stdint.h>

typedef struct ogm_present ogm_present;

/* Opens "sdl2", "fbdev" or "none", falling back to fbdev then none. */
ogm_present *present_open(const char *kind);

/* Headless presenters report zero width and height. */
void present_info(const ogm_present *present, int *w, int *h, int *rotate180);

/* The supplied RGB565 frame has w * h pixels with no row padding. */
int present_frame(ogm_present *present, const uint16_t *rgb565_device_frame);
void present_close(ogm_present *present);

#endif
