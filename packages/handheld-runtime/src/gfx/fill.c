#include "gfx.h"

#include <stddef.h>

#include "blend.h"

uint32_t ogm_gfx_premultiply(uint32_t argb) {
  return (argb & ~OGM_RGB_MASK) | (modulate(argb, argb >> 24) & OGM_RGB_MASK);
}

uint32_t ogm_gfx_modulate(uint32_t premul, uint8_t alpha) {
  return modulate(premul, alpha);
}

static int clipped_edge(int64_t edge, int max) {
  if (edge <= 0)
    return 0;
  if (edge >= max)
    return max;
  return (int)edge;
}

static int64_t far_edge(int64_t start, int64_t extent) {
  if (extent > 0 && start > INT64_MAX - extent)
    return INT64_MAX;
  if (extent < 0 && start < INT64_MIN - extent)
    return INT64_MIN;
  return start + extent;
}

static void fill_rect(ogm_fb_t *fb, int64_t x, int64_t y, int64_t w, int64_t h,
                      uint32_t color, uint32_t mask, bool clear) {
  int x1 = clipped_edge(far_edge(x, w), fb->w);
  int x0 = clipped_edge(x, fb->w);
  int y1 = clipped_edge(far_edge(y, h), fb->h);
  int y0 = clipped_edge(y, fb->h);
  int left = w < 0 ? x1 : x0;
  int right = w < 0 ? x0 : x1;
  int top = h < 0 ? y1 : y0;
  int bottom = h < 0 ? y0 : y1;
  if (left >= right || top >= bottom || (!clear && color >> 24 == 0))
    return;

  bool replace = clear || color >> 24 == 255;
  for (int row = top; row < bottom; row++) {
    uint32_t *pixels = fb->px + (size_t)row * fb->w;
    if (replace) {
      for (int col = left; col < right; col++)
        pixels[col] = color & mask;
    } else {
      for (int col = left; col < right; col++)
        pixels[col] = source_over(pixels[col], color) & mask;
    }
  }
}

void ogm_gfx_fill(ogm_fb_t *fb, int64_t x, int64_t y, int64_t w, int64_t h,
                  uint32_t premul) {
  fill_rect(fb, x, y, w, h, premul, OGM_RGB_MASK, false);
}

void ogm_gfx_layer_fill(ogm_fb_t *layer, int64_t x, int64_t y, int64_t w,
                        int64_t h, uint32_t premul) {
  fill_rect(layer, x, y, w, h, premul, UINT32_MAX, false);
}

void ogm_gfx_clear(ogm_fb_t *fb, int64_t x, int64_t y, int64_t w, int64_t h) {
  fill_rect(fb, x, y, w, h, 0, UINT32_MAX, true);
}
