#include "fb.h"
#include "gfx.h"

#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define STB_IMAGE_WRITE_IMPLEMENTATION
#include "stb_image_write.h"

static void rgb_row(unsigned char *out, const uint32_t *pixels, int width) {
  for (int x = 0; x < width; x++) {
    uint32_t rgb = pixels[x];
    *out++ = (unsigned char)(rgb >> 16);
    *out++ = (unsigned char)(rgb >> 8);
    *out++ = (unsigned char)rgb;
  }
}

static bool write_ppm(FILE *file, const ogm_fb_t *fb) {
  size_t row_bytes = (size_t)fb->w * 3;
  unsigned char *row = malloc(row_bytes);
  if (!row)
    return false;
  bool ok = fprintf(file, "P6\n%d %d\n255\n", fb->w, fb->h) >= 0;
  for (int y = 0; ok && y < fb->h; y++) {
    rgb_row(row, fb->px + (size_t)y * fb->w, fb->w);
    ok = fwrite(row, 1, row_bytes, file) == row_bytes;
  }
  free(row);
  return ok;
}

static void write_png_bytes(void *context, void *data, int size) {
  FILE *file = context;
  fwrite(data, 1, (size_t)size, file);
}

static bool write_png(FILE *file, const ogm_fb_t *fb) {
  /* stb uses signed int for the filtered scanlines and compression buffer. */
  if ((size_t)fb->w * 3 + 1 > INT_MAX / 2U / (unsigned)fb->h)
    return false;
  int stride = fb->w * 3;
  unsigned char *rgb = malloc((size_t)stride * fb->h);
  if (!rgb)
    return false;
  for (int y = 0; y < fb->h; y++)
    rgb_row(rgb + (size_t)y * stride, fb->px + (size_t)y * fb->w, fb->w);
  bool ok = stbi_write_png_to_func(write_png_bytes, file, fb->w, fb->h, 3, rgb,
                                   stride) &&
            !ferror(file);
  free(rgb);
  return ok;
}

int ogm_fb_dump(const ogm_fb_t *fb, const char *path) {
  const char *extension = strrchr(path, '.');
  if (!extension || (strcmp(extension, ".png") && strcmp(extension, ".ppm"))) {
    fprintf(stderr, "ogmrt: dump: expected a .png or .ppm path: %s\n", path);
    return 1;
  }
  FILE *file = fopen(path, "wb");
  if (!file) {
    perror(path);
    return 1;
  }
  bool ok =
      !strcmp(extension, ".png") ? write_png(file, fb) : write_ppm(file, fb);
  if (fclose(file) != 0)
    ok = false;
  if (!ok)
    fprintf(stderr, "ogmrt: could not write frame dump: %s\n", path);
  return ok ? 0 : 1;
}

int ogm_fb_dump_screen(const ogm_fb_t *fb, const char *path, int w, int h,
                       bool rotate180) {
  return ogm_fb_dump_screen_overlay(fb, NULL, path, w, h, rotate180);
}

int ogm_fb_dump_screen_overlay(const ogm_fb_t *fb, const ogm_fb_t *overlay,
                              const char *path, int w, int h, bool rotate180) {
  if (!ogm_fb_valid_size(w, h) || fb->w > w / 2 || fb->h > h / 2) {
    fprintf(stderr, "ogmrt: screen %dx%d cannot fit logical %dx%d at 2x\n", w,
            h, fb->w, fb->h);
    return 1;
  }
  ogm_fb_t screen;
  if (ogm_fb_init(&screen, w, h))
    return 1;
  size_t count = (size_t)w * h;
  uint16_t *pixels = malloc(count * sizeof(*pixels));
  if (!pixels) {
    ogm_fb_free(&screen);
    return 1;
  }
  ogm_present_rgb565_overlay(fb, overlay, pixels, w, h, w, 2, rotate180);
  for (size_t i = 0; i < count; i++) {
    uint32_t r = pixels[i] >> 11;
    uint32_t g = (pixels[i] >> 5) & 63;
    uint32_t b = pixels[i] & 31;
    screen.px[i] = ((r << 3 | r >> 2) << 16) | ((g << 2 | g >> 4) << 8) |
                   (b << 3 | b >> 2);
  }
  free(pixels);
  int status = ogm_fb_dump(&screen, path);
  ogm_fb_free(&screen);
  return status;
}
