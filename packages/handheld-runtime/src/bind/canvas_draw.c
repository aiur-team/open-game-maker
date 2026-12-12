#include "canvas_internal.h"

#include <math.h>
#include <string.h>

#include "color.h"
#include "image.h"

bool ogm_canvas_integer(JSContext *ctx, JSValueConst value, double *result) {
  return JS_IsNumber(value) && JS_ToFloat64(ctx, result, value) == 0 &&
         isfinite(*result) && trunc(*result) == *result;
}

bool ogm_canvas_safe_integer(JSContext *ctx, JSValueConst value,
                             double *result) {
  return ogm_canvas_integer(ctx, value, result) && fabs(*result) < 0x1p53;
}

static JSValue integer_error(JSContext *ctx, const char *api) {
  return JS_ThrowTypeError(ctx,
                           "mini subset: %s requires integer coordinates or scales",
                           api);
}

static bool read_coordinates(JSContext *ctx, int n, JSValueConst *argv,
                             double *coordinates) {
  for (int i = 0; i < n; i++) {
    if (!ogm_canvas_integer(ctx, argv[i], &coordinates[i]))
      return false;
  }
  return true;
}

static void normalize_dimension(double *origin, double *size) {
  if (*size < 0) {
    *origin += *size;
    *size = -*size;
  }
}

static JSValue draw_image(JSContext *ctx, ogm_canvas_t *canvas, int argc,
                          JSValueConst *argv) {
  double p[8];
  if (argc < 3 || !read_coordinates(ctx, 2, argv + 1, p))
    return integer_error(ctx, "drawImage");
  if (argc != 3 && argc != 5 && argc != 9)
    return JS_ThrowTypeError(ctx, "mini subset: drawImage requires 3, 5 or 9 arguments");
  if (!read_coordinates(ctx, argc - 3, argv + 3, p + 2))
    return integer_error(ctx, "drawImage");

  const ogm_image_t *image = ogm_image_get(ctx, argv[0]);
  if (!image)
    return JS_ThrowTypeError(ctx, "mini subset: drawImage requires an open bitmap");

  double sx = 0, sy = 0, sw = image->fb.w, sh = image->fb.h;
  double dx = p[0], dy = p[1], dw = sw, dh = sh;
  if (argc == 5) {
    dw = p[2];
    dh = p[3];
  } else if (argc == 9) {
    sx = p[0];
    sy = p[1];
    sw = p[2];
    sh = p[3];
    dx = p[4];
    dy = p[5];
    dw = p[6];
    dh = p[7];
  }
  if (!dw || !dh || !sw || !sh || trunc(dw / sw) != dw / sw ||
      trunc(dh / sh) != dh / sh)
    return JS_ThrowTypeError(
        ctx, "mini subset: drawImage destination size requires nonzero integer multiples of the source size");

  normalize_dimension(&sx, &sw);
  normalize_dimension(&sy, &sh);
  normalize_dimension(&dx, &dw);
  normalize_dimension(&dy, &dh);
  ogm_draw_image(canvas->fb, &canvas->current, image, sx, sy, sw, sh, dx, dy,
                 dw / sw, dh / sh, false);
  return JS_UNDEFINED;
}

JSValue ogm_canvas_draw(JSContext *ctx, JSValueConst this_val, int argc,
                       JSValueConst *argv, int op, JSValueConst *data) {
  (void)this_val;
  ogm_canvas_t *canvas = ogm_canvas_state(data[0]);
  ogm_draw_state_t *state = &canvas->current;
  double p[4];
  switch (op) {
  case OGM_DRAW_IMAGE:
    return draw_image(ctx, canvas, argc, argv);
  case OGM_FILL_TEXT:
    return ogm_canvas_fill_text(ctx, canvas, argc, argv);
  case OGM_SAVE:
    if (canvas->depth == OGM_MINI_MAX_SAVE_DEPTH)
      return JS_ThrowRangeError(ctx, "mini subset: save() depth %d exceeded",
                                OGM_MINI_MAX_SAVE_DEPTH);
    canvas->stack[canvas->depth++] = *state;
    break;
  case OGM_RESTORE:
    if (canvas->depth)
      *state = canvas->stack[--canvas->depth];
    break;
  case OGM_FILL_RECT:
  case OGM_CLEAR_RECT:
    if (argc < 4 || !read_coordinates(ctx, 4, argv, p))
      return integer_error(ctx, op == OGM_FILL_RECT ? "fillRect" : "clearRect");
    ogm_draw_rect(canvas->fb, state, op == OGM_CLEAR_RECT, p[0], p[1], p[2], p[3]);
    break;
  case OGM_TRANSLATE:
    if (argc < 2 || !read_coordinates(ctx, 2, argv, p))
      return integer_error(ctx, "translate");
    state->tx += p[0] * state->sx;
    state->ty += p[1] * state->sy;
    break;
  case OGM_SCALE:
    if (argc < 2 || !read_coordinates(ctx, 2, argv, p))
      return integer_error(ctx, "scale");
    state->sx *= p[0];
    state->sy *= p[1];
    break;
  }
  return JS_UNDEFINED;
}

JSValue ogm_canvas_get_style(JSContext *ctx, JSValueConst this_val, int argc,
                            JSValueConst *argv, int key, JSValueConst *data) {
  (void)this_val;
  (void)argc;
  (void)argv;
  ogm_canvas_t *canvas = ogm_canvas_state(data[0]);
  switch (key) {
  case OGM_FILL_STYLE: {
    char color[OGM_COLOR_TEXT_CAPACITY];
    ogm_format_color(canvas->current.fill, color);
    return JS_NewString(ctx, color);
  }
  case OGM_GLOBAL_ALPHA:
    return JS_NewFloat64(ctx, canvas->current.alpha);
  case OGM_COMPOSITE:
    return JS_NewString(ctx, "source-over");
  case OGM_SMOOTHING:
    return JS_FALSE;
  default:
    return ogm_canvas_get_text(ctx, canvas, key);
  }
}

static JSValue set_fill_style(JSContext *ctx, ogm_draw_state_t *state,
                              JSValueConst value) {
  if (!JS_IsString(value))
    return ogm_canvas_unavailable(ctx, "CanvasRenderingContext2D.fillStyle");
  size_t length;
  const char *text = JS_ToCStringLen(ctx, &length, value);
  if (!text)
    return JS_EXCEPTION;
  bool ok = strlen(text) == length && ogm_parse_color(text, &state->fill);
  JS_FreeCString(ctx, text);
  return ok ? JS_UNDEFINED
            : ogm_canvas_unavailable(ctx, "CanvasRenderingContext2D.fillStyle");
}

JSValue ogm_canvas_set_style(JSContext *ctx, JSValueConst this_val, int argc,
                            JSValueConst *argv, int key, JSValueConst *data) {
  (void)this_val;
  JSValueConst value = argc ? argv[0] : JS_UNDEFINED;
  ogm_canvas_t *canvas = ogm_canvas_state(data[0]);
  ogm_draw_state_t *state = &canvas->current;
  switch (key) {
  case OGM_FILL_STYLE:
    return set_fill_style(ctx, state, value);
  case OGM_GLOBAL_ALPHA: {
    double alpha;
    if (JS_IsNumber(value) && JS_ToFloat64(ctx, &alpha, value) == 0 &&
        alpha >= 0 && alpha <= 1)
      state->alpha = alpha;
    return JS_UNDEFINED;
  }
  case OGM_COMPOSITE: {
    if (JS_IsString(value)) {
      size_t length;
      const char *text = JS_ToCStringLen(ctx, &length, value);
      if (!text)
        return JS_EXCEPTION;
      bool ok = length == sizeof("source-over") - 1 &&
                memcmp(text, "source-over", length) == 0;
      JS_FreeCString(ctx, text);
      if (ok)
        return JS_UNDEFINED;
    }
    return ogm_canvas_unavailable(ctx, "CanvasRenderingContext2D.globalCompositeOperation");
  }
  case OGM_SMOOTHING:
    return JS_IsBool(value) && !JS_ToBool(ctx, value)
               ? JS_UNDEFINED
               : ogm_canvas_unavailable(ctx, "CanvasRenderingContext2D.imageSmoothingEnabled");
  default:
    return ogm_canvas_set_text(ctx, canvas, key, value);
  }
}
