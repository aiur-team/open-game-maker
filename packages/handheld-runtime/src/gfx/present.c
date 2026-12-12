#include "gfx.h"

#include <stddef.h>
#include <string.h>

#include "blend.h"

static uint16_t rgb565(uint32_t rgb) {
  return (uint16_t)(((rgb >> 8) & 0xf800) | ((rgb >> 5) & 0x07e0) |
                    ((rgb >> 3) & 0x001f));
}

static void clear_borders(uint16_t *dst, int w, int h, int stride, int x, int y,
                          int content_w, int content_h) {
  int right = x + content_w;
  int bottom = y + content_h;
  for (int row = 0; row < h; row++) {
    uint16_t *line = dst + (size_t)row * stride;
    if (row < y || row >= bottom) {
      memset(line, 0, (size_t)w * sizeof(*dst));
    } else {
      memset(line, 0, (size_t)x * sizeof(*dst));
      memset(line + right, 0, (size_t)(w - right) * sizeof(*dst));
    }
  }
}

void ogm_present_rgb565_overlay(const ogm_fb_t *src, const ogm_fb_t *overlay,
                                uint16_t *dst, int dst_w, int dst_h,
                                int dst_stride_px, int scale, int rotate180) {
  if (!src || !src->px || !dst || scale < 1 || dst_w < 1 || dst_h < 1 ||
      dst_stride_px < dst_w ||
      (size_t)dst_stride_px > SIZE_MAX / sizeof(*dst) / (size_t)dst_h ||
      src->w < 1 || src->h < 1 || src->w > dst_w / scale ||
      src->h > dst_h / scale)
    return;
  if (overlay && (!overlay->px || overlay->w != src->w || overlay->h != src->h))
    overlay = NULL;

  int width = src->w * scale;
  int height = src->h * scale;
  int left = (dst_w - width) / 2;
  int top = (dst_h - height) / 2;
  int step = 1;
  int first_x = left;
  int first_y = top;
  if (rotate180) {
    first_x = dst_w - 1 - left;
    first_y = dst_h - 1 - top;
    left = dst_w - width - left;
    top = dst_h - height - top;
    step = -1;
  }
  if (width != dst_w || height != dst_h)
    clear_borders(dst, dst_w, dst_h, dst_stride_px, left, top, width, height);

  for (int y = 0; y < src->h; y++) {
    size_t offset = (size_t)y * src->w;
    int row = first_y + step * y * scale;
    uint16_t *out = dst + (size_t)row * dst_stride_px;
    int column = first_x;
    for (int x = 0; x < src->w; x++) {
      uint32_t rgb = src->px[offset + x];
      if (overlay)
        rgb = source_over(rgb, overlay->px[offset + x]);
      uint16_t packed = rgb565(rgb);
      for (int repeat = 0; repeat < scale; repeat++, column += step)
        out[column] = packed;
    }
    for (int repeat = 1; repeat < scale; repeat++) {
      uint16_t *line = dst + (size_t)(row + step * repeat) * dst_stride_px;
      memcpy(line + left, out + left, (size_t)width * sizeof(*dst));
    }
  }
}

void ogm_present_rgb565(const ogm_fb_t *src, uint16_t *dst, int dst_w,
                        int dst_h, int dst_stride_px, int scale,
                        int rotate180) {
  ogm_present_rgb565_overlay(src, NULL, dst, dst_w, dst_h, dst_stride_px, scale,
                             rotate180);
}
