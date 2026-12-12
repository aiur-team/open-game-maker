#include "font.h"

#include <math.h>
#include <stdlib.h>

// QuickJS provides well-formed UTF-8, with unmatched UTF-16 surrogates
// preserved as individual code points, just like the JS string iterator.
uint32_t ogm_text_next(const char **text) {
  const unsigned char *p = (const unsigned char *)*text;
  uint32_t point = *p++;
  if (point >= 0xc0) {
    unsigned tail = point < 0xe0 ? 1 : point < 0xf0 ? 2 : 3;
    point &= 0x7f >> (tail + 1);
    for (; tail; tail--)
      point = (point << 6) | (*p++ & 0x3f);
  }
  *text = (const char *)p;
  return point;
}

int ogm_glyph_compare(const void *left, const void *right) {
  uint32_t a = ((const ogm_glyph_t *)left)->codepoint;
  uint32_t b = ((const ogm_glyph_t *)right)->codepoint;
  return (a > b) - (a < b);
}

static const ogm_glyph_t *find_glyph(const ogm_font_t *font, uint32_t point) {
  if (!font->glyph_count)
    return NULL;
  ogm_glyph_t key = {.codepoint = point};
  return bsearch(&key, font->glyphs, font->glyph_count, sizeof(key),
                 ogm_glyph_compare);
}

static const ogm_glyph_t *glyph_or_fallback(const ogm_font_t *font,
                                           uint32_t point,
                                           const ogm_glyph_t *fallback) {
  const ogm_glyph_t *glyph = find_glyph(font, point);
  return glyph ? glyph : fallback;
}

void ogm_draw_text(ogm_fb_t *fb, const ogm_draw_state_t *state,
                   const ogm_font_t *font, const ogm_image_t *atlas,
                   const char *text, size_t length, double x, double y) {
  double scale = state->font_scale;
  double missing_advance = floor(font->size / 2);
  const ogm_glyph_t *fallback = find_glyph(font, '?');
  const char *end = text + length;
  if (state->align == OGM_ALIGN_CENTER || state->align == OGM_ALIGN_RIGHT) {
    double width = 0;
    for (const char *p = text; p < end;) {
      const ogm_glyph_t *glyph =
          glyph_or_fallback(font, ogm_text_next(&p), fallback);
      width += (glyph ? glyph->advance : missing_advance) * scale;
    }
    x -= state->align == OGM_ALIGN_CENTER ? floor(width / 2) : width;
  }
  if (state->baseline == OGM_BASELINE_ALPHABETIC)
    y -= font->ascent * scale;
  else if (state->baseline == OGM_BASELINE_MIDDLE)
    y -= floor(font->line_height * scale / 2);

  while (text < end) {
    const ogm_glyph_t *glyph =
        glyph_or_fallback(font, ogm_text_next(&text), fallback);
    if (glyph && glyph->w && glyph->h)
      ogm_draw_image(fb, state, atlas, glyph->x, glyph->y, glyph->w, glyph->h,
                     x + glyph->offset_x * scale, y + glyph->offset_y * scale,
                     scale, scale, true);
    x += (glyph ? glyph->advance : missing_advance) * scale;
  }
}
