#include "fb.h"

#include <stddef.h>
#include <stdlib.h>

bool ogm_fb_valid_size(int w, int h) {
  return w > 0 && h > 0 && (size_t)w <= SIZE_MAX / sizeof(uint32_t) / (size_t)h;
}

int ogm_fb_init(ogm_fb_t *fb, int w, int h) {
  if (!ogm_fb_valid_size(w, h))
    return -1;
  uint32_t *pixels = calloc((size_t)w * h, sizeof(*pixels));
  if (!pixels)
    return -1;
  *fb = (ogm_fb_t){w, h, pixels};
  return 0;
}

void ogm_fb_free(ogm_fb_t *fb) {
  free(fb->px);
  *fb = (ogm_fb_t){0};
}

void ogm_fb_fill(ogm_fb_t *fb, int x, int y, int w, int h, uint32_t rgb) {
  if (w <= 0 || h <= 0)
    return;
  int64_t right = (int64_t)x + w;
  int64_t bottom = (int64_t)y + h;
  if (right > fb->w)
    right = fb->w;
  if (bottom > fb->h)
    bottom = fb->h;
  int left = x < 0 ? 0 : x;
  int top = y < 0 ? 0 : y;
  if (left >= right || top >= bottom)
    return;
  rgb &= UINT32_C(0x00ffffff);
  for (int row = top; row < bottom; row++) {
    uint32_t *pixels = fb->px + (size_t)row * fb->w;
    for (int col = left; col < right; col++)
      pixels[col] = rgb;
  }
}
