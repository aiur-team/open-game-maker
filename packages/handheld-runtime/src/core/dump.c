#include "fb.h"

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
