#ifndef OGM_FB_H
#define OGM_FB_H

#include <stdbool.h>
#include <stdint.h>

/* XRGB8888 pixels in row-major order. */
typedef struct {
  int w;
  int h;
  uint32_t *px;
} ogm_fb_t;

bool ogm_fb_valid_size(int w, int h);
int ogm_fb_init(ogm_fb_t *fb, int w, int h);
void ogm_fb_free(ogm_fb_t *fb);
void ogm_fb_fill(ogm_fb_t *fb, int x, int y, int w, int h, uint32_t rgb);
int ogm_fb_dump(const ogm_fb_t *fb, const char *path);
int ogm_fb_dump_screen(const ogm_fb_t *fb, const char *path, int w, int h,
                       bool rotate180);
int ogm_fb_dump_screen_overlay(const ogm_fb_t *fb, const ogm_fb_t *overlay,
                              const char *path, int w, int h, bool rotate180);

#endif
