#include "cli_present.h"
#include "gfx.h"

#include <stdio.h>
#include <string.h>

struct ogm_present {
  int w, h;
};

static ogm_present sdl2 = {.w = 160, .h = 120};
static ogm_present fbdev = {.w = 640, .h = 480};
static ogm_fb_t logical = {.w = 320, .h = 240};
static bool sdl2_closed;
static bool tick_attached;

ogm_present *present_open(const char *kind) {
  if (!strcmp(kind, "sdl2"))
    return &sdl2;
  if (!strcmp(kind, "fbdev") && sdl2_closed)
    return &fbdev;
  return NULL;
}

void present_close(ogm_present *present) {
  if (present == &sdl2)
    sdl2_closed = true;
}

void present_info(const ogm_present *present, int *w, int *h, int *rotate180) {
  *w = present->w;
  *h = present->h;
  *rotate180 = 0;
}

int present_frame(ogm_present *present, const uint16_t *pixels) {
  (void)present;
  (void)pixels;
  return 0;
}

ogm_fb_t *ogm_rt_fb(ogm_rt_t *rt) {
  (void)rt;
  return &logical;
}

const ogm_fb_t *ogm_rt_player_overlay(const ogm_rt_t *rt) {
  (void)rt;
  return NULL;
}

void ogm_rt_on_tick(ogm_rt_t *rt, void (*fn)(void *, uint32_t), void *user) {
  (void)rt;
  tick_attached = fn && user;
}

void ogm_present_rgb565_overlay(const ogm_fb_t *src, const ogm_fb_t *overlay,
                                uint16_t *dst, int w, int h, int stride,
                                int scale, int rotate180) {
  (void)src;
  (void)overlay;
  (void)dst;
  (void)w;
  (void)h;
  (void)stride;
  (void)scale;
  (void)rotate180;
}

int main(void) {
  cli_present_t display = {0};
  int status = cli_present_attach(&display, NULL, "sdl2", false);
  bool ok = status == OGM_OK && sdl2_closed && display.backend == &fbdev &&
            tick_attached;
  cli_present_close(&display);
  if (!ok)
    fputs("expected fbdev presentation when the SDL2 display is too small\n",
          stderr);
  return ok ? 0 : 1;
}
