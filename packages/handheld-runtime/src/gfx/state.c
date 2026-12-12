#include "state.h"

#include <math.h>

ogm_draw_state_t ogm_draw_state_default(void) {
  return (ogm_draw_state_t){
      .sx = 1, .sy = 1, .alpha = 1, .fill = 0xff000000u, .font_scale = 1};
}

uint8_t ogm_draw_alpha(const ogm_draw_state_t *state) {
  return (uint8_t)(state->alpha * 255 + 0.5);
}

uint32_t ogm_draw_color(const ogm_draw_state_t *state) {
  return ogm_gfx_modulate(ogm_gfx_premultiply(state->fill),
                          ogm_draw_alpha(state));
}

void ogm_draw_rect(ogm_fb_t *fb, const ogm_draw_state_t *state, bool clear,
                   double x, double y, double w, double h) {
  double x0 = state->tx + x * state->sx;
  double y0 = state->ty + y * state->sy;
  double x1 = state->tx + (x + w) * state->sx;
  double y1 = state->ty + (y + h) * state->sy;
  if (isnan(x0) || isnan(x1) || isnan(y0) || isnan(y1))
    return;
  double left = fmax(0, fmin(x0, x1));
  double top = fmax(0, fmin(y0, y1));
  double right = fmin(fb->w, fmax(x0, x1));
  double bottom = fmin(fb->h, fmax(y0, y1));
  if (left >= right || top >= bottom)
    return;
  if (clear)
    ogm_gfx_clear(fb, (int)left, (int)top, (int)(right - left),
                  (int)(bottom - top));
  else
    ogm_gfx_fill(fb, (int)left, (int)top, (int)(right - left),
                 (int)(bottom - top), ogm_draw_color(state));
}

typedef struct {
  int source;
  int count;
  int64_t origin;
  int64_t step;
} raster_axis_t;

static bool clip_large_axis(raster_axis_t *axis, double origin, double step,
                            int limit) {
  if (!isfinite(origin) || !isfinite(step))
    return false;

  bool reverse = step < 0;
  double start = origin;
  for (int i = 0; i < axis->count; i++) {
    double end = fma(i + 1, step, origin);
    if (reverse ? end < limit : end > 0) {
      if (reverse ? start <= 0 : start >= limit)
        return false;

      // A span no wider than the viewport cannot bring an out-of-range
      // origin into view with at most INT_MAX source texels. At most one
      // texel boundary is visible, so preserve it using a viewport-wide step.
      axis->step = reverse ? -limit : limit;
      if (reverse ? end > 0 : end < limit)
        axis->origin = (int64_t)end - axis->step;
      else
        axis->origin = (int64_t)(reverse ? fmin(start, limit) : fmax(start, 0));
      axis->source += i;
      axis->count -= i;
      return true;
    }
    start = end;
  }
  return false;
}

static inline bool plan_raster_axis(raster_axis_t *axis, double origin,
                                    double step, int limit) {
  if (origin >= -0x1p63 && origin < 0x1p63 && step >= -0x1p63 &&
      step < 0x1p63) {
    axis->origin = (int64_t)origin;
    axis->step = (int64_t)step;
    return true;
  }
  return clip_large_axis(axis, origin, step, limit);
}

void ogm_draw_image(ogm_fb_t *fb, const ogm_draw_state_t *state,
                    const ogm_image_t *image, double sx, double sy,
                    double sw, double sh, double dx, double dy,
                    double scale_x, double scale_y, bool tint) {
  double left = fmax(0, sx);
  double top = fmax(0, sy);
  double right = fmin(image->fb.w, sx + sw);
  double bottom = fmin(image->fb.h, sy + sh);
  if (left >= right || top >= bottom)
    return;

  // Cropping a source rectangle also moves the destination's starting edge.
  double x = state->tx + (dx + (left - sx) * scale_x) * state->sx;
  double y = state->ty + (dy + (top - sy) * scale_y) * state->sy;
  double step_x = scale_x * state->sx;
  double step_y = scale_y * state->sy;
  raster_axis_t horizontal = {.source = (int)left, .count = (int)(right - left)};
  raster_axis_t vertical = {.source = (int)top, .count = (int)(bottom - top)};
  if (step_x == 0 || step_y == 0 ||
      !plan_raster_axis(&horizontal, x, step_x, fb->w) ||
      !plan_raster_axis(&vertical, y, step_y, fb->h))
    return;

  if (tint)
    ogm_gfx_blit_mask(fb, image, horizontal.source, vertical.source,
                      horizontal.count, vertical.count, horizontal.origin,
                      vertical.origin, horizontal.step, vertical.step,
                      ogm_draw_color(state));
  else
    ogm_gfx_blit(fb, image, horizontal.source, vertical.source,
                 horizontal.count, vertical.count, horizontal.origin,
                 vertical.origin, horizontal.step, vertical.step,
                 ogm_draw_alpha(state));
}
