#ifndef OGM_BIND_CANVAS_INTERNAL_H
#define OGM_BIND_CANVAS_INTERNAL_H

#include "canvas.h"
#include "font.h"
#include "subset_gen.h"

typedef struct ogm_canvas_font {
  struct ogm_canvas_font *next;
  ogm_font_t metrics;
  JSValue atlas;
  char *family;
} ogm_canvas_font_t;

typedef struct {
  ogm_fb_t *fb;
  ogm_draw_state_t current;
  ogm_draw_state_t stack[OGM_MINI_MAX_SAVE_DEPTH];
  unsigned depth;
  ogm_canvas_font_t *fonts;
  ogm_canvas_font_t *default_font;
} ogm_canvas_t;

enum {
  OGM_DRAW_IMAGE,
  OGM_FILL_RECT,
  OGM_CLEAR_RECT,
  OGM_FILL_TEXT,
  OGM_SAVE,
  OGM_RESTORE,
  OGM_FILL_STYLE,
  OGM_FONT,
  OGM_TEXT_ALIGN,
  OGM_TEXT_BASELINE,
  OGM_GLOBAL_ALPHA,
  OGM_COMPOSITE,
  OGM_TRANSLATE,
  OGM_SCALE,
  OGM_SMOOTHING
};

static inline ogm_canvas_t *ogm_canvas_state(JSValueConst holder) {
  return JS_GetOpaque(holder, JS_GetClassID(holder));
}

bool ogm_canvas_integer(JSContext *ctx, JSValueConst value, double *result);
bool ogm_canvas_safe_integer(JSContext *ctx, JSValueConst value,
                             double *result);
JSValue ogm_canvas_unavailable(JSContext *ctx, const char *api);

JSCFunctionData ogm_canvas_draw;
JSCFunctionData ogm_canvas_get_style;
JSCFunctionData ogm_canvas_set_style;
JSCFunctionData ogm_canvas_register_font;

JSValue ogm_canvas_fill_text(JSContext *ctx, ogm_canvas_t *canvas, int argc,
                             JSValueConst *argv);
JSValue ogm_canvas_get_text(JSContext *ctx, const ogm_canvas_t *canvas, int key);
JSValue ogm_canvas_set_text(JSContext *ctx, ogm_canvas_t *canvas, int key,
                            JSValueConst value);
void ogm_canvas_free_fonts(JSRuntime *rt, ogm_canvas_font_t *font);
void ogm_canvas_mark_fonts(JSRuntime *rt, const ogm_canvas_font_t *font,
                           JS_MarkFunc *mark);

#endif
