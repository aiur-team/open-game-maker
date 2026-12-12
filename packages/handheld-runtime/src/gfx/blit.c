#include "gfx.h"

#include <stddef.h>
#include <string.h>

#include "blend.h"

typedef struct {
  int first;
  int end;
  int sample;
  int direction;
  uint64_t span;
  uint64_t remaining;
} axis_t;

static uint64_t magnitude(int64_t n) {
  return n < 0 ? 0 - (uint64_t)n : (uint64_t)n;
}

/* Evaluate origin +/- span * count clipped to [0, limit]. Bound the
 * multiplication first so extreme transforms also work on 32-bit targets. */
static int destination_edge(int64_t origin, uint64_t count, uint64_t span,
                            bool reverse, int limit) {
  if (reverse) {
    if (origin <= 0 || count > (uint64_t)origin / span)
      return 0;
    uint64_t value = (uint64_t)origin - count * span;
    return value < (uint64_t)limit ? (int)value : limit;
  }

  if (origin >= limit || count > ((uint64_t)limit - (uint64_t)origin) / span)
    return limit;
  uint64_t distance = count * span;
  if (origin < 0) {
    uint64_t outside = magnitude(origin);
    return distance <= outside ? 0 : (int)(distance - outside);
  }
  return (int)(origin + (int64_t)distance);
}

/* Clip in source space first, then keep the untrimmed sampling phase when
 * clipping the destination. `remaining` counts the visible pixels left in
 * the first replicated source texel. */
static bool plan_axis(axis_t *axis, int64_t source, int64_t size,
                      int source_limit, int64_t origin, int64_t scale,
                      int dest_limit) {
  if (size <= 0 || scale == 0 || source >= source_limit || source <= -size)
    return false;
  int64_t start = source > 0 ? source : 0;
  int64_t stop =
      source > (int64_t)source_limit - size ? source_limit : source + size;
  uint64_t span = magnitude(scale);
  bool reverse = scale < 0;
  int a = destination_edge(origin, (uint64_t)(start - source), span, reverse,
                           dest_limit);
  int b = destination_edge(origin, (uint64_t)(stop - source), span, reverse,
                           dest_limit);
  int first = reverse ? b : a;
  int end = reverse ? a : b;
  if (first >= end)
    return false;

  uint64_t delta = reverse ? (uint64_t)origin - (uint64_t)first - 1
                           : (uint64_t)first - (uint64_t)origin;
  *axis = (axis_t){
      .first = first,
      .end = end,
      .sample = (int)(source + (int64_t)(delta / span)),
      .direction = reverse ? -1 : 1,
      .span = span,
      .remaining = reverse ? delta % span + 1 : span - delta % span,
  };
  return true;
}

static void next_sample(axis_t *axis) {
  if (--axis->remaining == 0) {
    axis->sample += axis->direction;
    axis->remaining = axis->span;
  }
}

typedef struct {
  uint32_t tint;
  uint32_t channels;
  uint8_t alpha;
  bool mask;
} paint_t;

static inline void paint_pixel(uint32_t *out, uint32_t pixel, paint_t paint) {
  if (pixel >> 24 == 0)
    return;
  if (paint.mask)
    pixel = modulate(paint.tint, pixel >> 24);
  else if (paint.alpha != 255)
    pixel = modulate(pixel, paint.alpha);
  *out = source_over(*out, pixel) & paint.channels;
}

static void blit(ogm_fb_t *fb, const ogm_image_t *img, int64_t sx, int64_t sy,
                 int64_t sw, int64_t sh, int64_t dx, int64_t dy,
                 int64_t scale_x, int64_t scale_y, paint_t paint) {
  axis_t horizontal, vertical;
  if (paint.alpha == 0 ||
      !plan_axis(&horizontal, sx, sw, img->fb.w, dx, scale_x, fb->w) ||
      !plan_axis(&vertical, sy, sh, img->fb.h, dy, scale_y, fb->h))
    return;

  bool opaque = img->opaque && !paint.mask && paint.alpha == 255;
  int width = horizontal.end - horizontal.first;
  for (int y = vertical.first; y < vertical.end; y++) {
    const uint32_t *source = img->fb.px + (size_t)vertical.sample * img->fb.w;
    uint32_t *out = fb->px + (size_t)y * fb->w + horizontal.first;
    if (scale_x == 1) {
      source += horizontal.sample;
      if (opaque && paint.channels == UINT32_MAX) {
        memcpy(out, source, (size_t)width * sizeof(*out));
      } else if (opaque) {
        for (int x = 0; x < width; x++)
          out[x] = source[x] & OGM_RGB_MASK;
      } else {
        for (int x = 0; x < width; x++)
          paint_pixel(out + x, source[x], paint);
      }
    } else {
      axis_t cursor = horizontal;
      for (int x = 0; x < width; x++) {
        paint_pixel(out + x, source[cursor.sample], paint);
        next_sample(&cursor);
      }
    }
    next_sample(&vertical);
  }
}

void ogm_gfx_blit(ogm_fb_t *fb, const ogm_image_t *img, int64_t sx, int64_t sy,
                  int64_t sw, int64_t sh, int64_t dx, int64_t dy,
                  int64_t scale_x, int64_t scale_y, uint8_t alpha) {
  blit(fb, img, sx, sy, sw, sh, dx, dy, scale_x, scale_y,
       (paint_t){.channels = OGM_RGB_MASK, .alpha = alpha});
}

void ogm_gfx_blit_mask(ogm_fb_t *fb, const ogm_image_t *img, int64_t sx,
                       int64_t sy, int64_t sw, int64_t sh, int64_t dx,
                       int64_t dy, int64_t scale_x, int64_t scale_y,
                       uint32_t tint) {
  blit(fb, img, sx, sy, sw, sh, dx, dy, scale_x, scale_y,
       (paint_t){.channels = OGM_RGB_MASK,
                 .tint = tint,
                 .alpha = tint >> 24,
                 .mask = true});
}

void ogm_gfx_layer_blit(ogm_fb_t *layer, const ogm_image_t *img, int64_t sx,
                        int64_t sy, int64_t sw, int64_t sh, int64_t dx,
                        int64_t dy, int64_t scale_x, int64_t scale_y,
                        uint8_t alpha) {
  blit(layer, img, sx, sy, sw, sh, dx, dy, scale_x, scale_y,
       (paint_t){.channels = UINT32_MAX, .alpha = alpha});
}

void ogm_gfx_layer_blit_mask(ogm_fb_t *layer, const ogm_image_t *img,
                             int64_t sx, int64_t sy, int64_t sw, int64_t sh,
                             int64_t dx, int64_t dy, int64_t scale_x,
                             int64_t scale_y, uint32_t tint) {
  blit(layer, img, sx, sy, sw, sh, dx, dy, scale_x, scale_y,
       (paint_t){.channels = UINT32_MAX,
                 .tint = tint,
                 .alpha = tint >> 24,
                 .mask = true});
}
