#include "cli_present.h"
#include "gfx.h"

#include <stdlib.h>
#include <string.h>

void cli_present_close(cli_present_t *display) {
  present_close(display->backend);
  free(display->pixels);
  *display = (cli_present_t){0};
}

int cli_present_open(cli_present_t *display, const char *kind,
                     bool force_rotate) {
  if (!strcmp(kind, "none"))
    return OGM_OK;
  display->backend = present_open(kind);
  if (!display->backend)
    return OGM_OOM;

  present_info(display->backend, &display->w, &display->h, &display->rotate180);
  display->fallback_fbdev = !strcmp(kind, "sdl2");
  display->force_rotate = force_rotate;
  if (force_rotate)
    display->rotate180 = 1;
  return OGM_OK;
}

static int configure(cli_present_t *display, ogm_rt_t *rt, ogm_fb_t *logical,
                     const char *kind, bool force_rotate) {
  if (!display->backend) {
    int status = cli_present_open(display, kind, force_rotate);
    if (status)
      return status;
  }
  if (!display->w || !display->h) {
    cli_present_close(display);
    return OGM_OK;
  }
  if (display->w < logical->w || display->h < logical->h) {
    cli_present_close(display);
    if (!strcmp(kind, "sdl2")) {
      fputs("present: logical frame exceeds SDL2 display, trying fbdev\n",
            stderr);
      return configure(display, rt, logical, "fbdev", force_rotate);
    }
    fputs("present: logical frame exceeds display, using none\n", stderr);
    return OGM_OK;
  }

  display->logical = logical;
  display->runtime = rt;
  display->scale =
      logical->w <= display->w / 2 && logical->h <= display->h / 2 ? 2 : 1;
  if ((size_t)display->w > SIZE_MAX / sizeof(*display->pixels) / display->h)
    return OGM_OOM;
  display->pixels =
      malloc((size_t)display->w * display->h * sizeof(*display->pixels));
  if (!display->pixels) {
    fputs("present: could not allocate device frame\n", stderr);
    return OGM_OOM;
  }
  return OGM_OK;
}

static bool draw_frame(cli_present_t *display) {
  if (!display->backend)
    return true;
  ogm_present_rgb565_overlay(display->logical,
                             ogm_rt_player_overlay(display->runtime),
                             display->pixels, display->w, display->h,
                             display->w, display->scale, display->rotate180);
  return present_frame(display->backend, display->pixels) == 0;
}

static void draw(void *opaque, uint32_t tick) {
  (void)tick;
  cli_present_t *display = opaque;
  if (draw_frame(display))
    return;
  ogm_fb_t *logical = display->logical;
  ogm_rt_t *rt = display->runtime;
  bool fallback = display->fallback_fbdev;
  bool force_rotate = display->force_rotate;
  cli_present_close(display);
  if (fallback) {
    fputs("present: retrying frame with fbdev\n", stderr);
    if (configure(display, rt, logical, "fbdev", force_rotate) == OGM_OK &&
        draw_frame(display))
      return;
  }
  cli_present_close(display);
  fputs("present: disabling display after write failure\n", stderr);
}

int cli_present_attach(cli_present_t *display, ogm_rt_t *rt, const char *kind,
                       bool force_rotate) {
  if (!strcmp(kind, "none"))
    return OGM_OK;
  int status = configure(display, rt, ogm_rt_fb(rt), kind, force_rotate);
  if (!status && display->backend)
    ogm_rt_on_tick(rt, draw, display);
  return status;
}
