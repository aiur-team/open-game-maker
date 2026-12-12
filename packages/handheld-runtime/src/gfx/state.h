#ifndef OGM_GFX_STATE_H
#define OGM_GFX_STATE_H

#include <stdint.h>

#include "gfx.h"

typedef enum { OGM_ALIGN_START, OGM_ALIGN_LEFT, OGM_ALIGN_CENTER,
               OGM_ALIGN_RIGHT } ogm_text_align_t;
typedef enum { OGM_BASELINE_ALPHABETIC, OGM_BASELINE_TOP,
               OGM_BASELINE_MIDDLE } ogm_text_baseline_t;

struct ogm_canvas_font;

typedef struct {
  double tx, ty;
  double sx, sy;
  double alpha;
  uint32_t fill;
  const struct ogm_canvas_font *font;
  double font_scale;
  ogm_text_align_t align;
  ogm_text_baseline_t baseline;
} ogm_draw_state_t;

ogm_draw_state_t ogm_draw_state_default(void);
uint8_t ogm_draw_alpha(const ogm_draw_state_t *state);
uint32_t ogm_draw_color(const ogm_draw_state_t *state);
void ogm_draw_rect(ogm_fb_t *fb, const ogm_draw_state_t *state, bool clear,
                   double x, double y, double w, double h);
void ogm_draw_image(ogm_fb_t *fb, const ogm_draw_state_t *state,
                    const ogm_image_t *image, double sx, double sy,
                    double sw, double sh, double dx, double dy,
                    double scale_x, double scale_y, bool tint);

#endif
