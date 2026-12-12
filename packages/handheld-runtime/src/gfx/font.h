#ifndef OGM_GFX_FONT_H
#define OGM_GFX_FONT_H

#include <stddef.h>

#include "state.h"

typedef struct {
  uint32_t codepoint;
  int x, y, w, h;
  double offset_x, offset_y, advance;
} ogm_glyph_t;

typedef struct ogm_font {
  double size, line_height, ascent;
  size_t glyph_count;
  ogm_glyph_t *glyphs;
} ogm_font_t;

uint32_t ogm_text_next(const char **text);
int ogm_glyph_compare(const void *left, const void *right);
void ogm_draw_text(ogm_fb_t *fb, const ogm_draw_state_t *state,
                   const ogm_font_t *font, const ogm_image_t *atlas,
                   const char *text, size_t length, double x, double y);

#endif
