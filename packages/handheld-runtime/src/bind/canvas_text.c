#include "canvas_internal.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "image.h"

static JSValue font_error(JSContext *ctx, const char *reason) {
  return JS_ThrowTypeError(ctx, "mini subset: registerBitmapFont() %s", reason);
}

static bool family_name(const char *text, size_t length) {
  if (!length)
    return false;
  for (size_t i = 0; i < length; i++) {
    char c = text[i];
    if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
          (c >= '0' && c <= '9') || c == '_' || c == '-'))
      return false;
  }
  return true;
}

static int read_metadata(JSContext *ctx, JSValueConst definition,
                         ogm_canvas_font_t *font, JSValue *glyphs) {
  const char *const keys[] = {"family", "size", "lineHeight", "ascent", "atlas",
                              "glyphs"};
  JSValue values[6] = {JS_UNDEFINED, JS_UNDEFINED, JS_UNDEFINED,
                       JS_UNDEFINED, JS_UNDEFINED, JS_UNDEFINED};
  int status = -1;
  if (!JS_IsObject(definition)) {
    font_error(ctx, "needs valid bitmap font metadata");
    return status;
  }
  for (size_t i = 0; i < sizeof(keys) / sizeof(*keys); i++) {
    values[i] = JS_GetPropertyStr(ctx, definition, keys[i]);
    if (JS_IsException(values[i]))
      goto done;
  }
  ogm_font_t *metrics = &font->metrics;
  if (!JS_IsString(values[0]) ||
      !ogm_canvas_safe_integer(ctx, values[1], &metrics->size) ||
      !ogm_canvas_safe_integer(ctx, values[2], &metrics->line_height) ||
      !ogm_canvas_safe_integer(ctx, values[3], &metrics->ascent) ||
      metrics->size <= 0 || metrics->line_height <= 0 || metrics->ascent < 0 ||
      metrics->ascent > metrics->line_height || !JS_IsString(values[4]) ||
      !JS_IsObject(values[5]) || JS_IsArray(values[5])) {
    font_error(ctx, "needs valid bitmap font metadata");
    goto done;
  }
  size_t path_length;
  const char *path = JS_ToCStringLen(ctx, &path_length, values[4]);
  if (!path)
    goto done;
  JS_FreeCString(ctx, path);
  if (!path_length) {
    font_error(ctx, "needs valid bitmap font metadata");
    goto done;
  }

  size_t length;
  const char *name = JS_ToCStringLen(ctx, &length, values[0]);
  if (!name)
    goto done;
  if (family_name(name, length))
    font->family = js_strndup(ctx, name, length);
  else
    font_error(ctx, "needs valid bitmap font metadata");
  JS_FreeCString(ctx, name);
  if (font->family) {
    *glyphs = JS_DupValue(ctx, values[5]);
    status = 0;
  }

done:
  for (size_t i = 0; i < sizeof(values) / sizeof(*values); i++)
    JS_FreeValue(ctx, values[i]);
  return status;
}

static int metric_error(JSContext *ctx, JSValueConst key, const char *kind) {
  JSValue quoted = JS_JSONStringify(ctx, key, JS_UNDEFINED, JS_UNDEFINED);
  if (!JS_IsException(quoted)) {
    const char *name = JS_ToCString(ctx, quoted);
    if (name) {
      JS_ThrowTypeError(ctx, "mini subset: registerBitmapFont() has %s metrics for %s",
                        kind, name);
      JS_FreeCString(ctx, name);
    }
    JS_FreeValue(ctx, quoted);
  }
  return -1;
}

static int read_glyph(JSContext *ctx, JSValueConst key, JSValueConst tuple,
                      int w, int h, ogm_glyph_t *out) {
  size_t length;
  const char *name = JS_ToCStringLen(ctx, &length, key);
  if (!name)
    return -1;
  const char *p = name;
  uint32_t codepoint = length ? ogm_text_next(&p) : 0;
  bool one_character = length && p == name + length;
  JS_FreeCString(ctx, name);
  if (!one_character || !JS_IsArray(tuple))
    return metric_error(ctx, key, "invalid");
  int64_t tuple_length;
  if (JS_GetLength(ctx, tuple, &tuple_length) < 0)
    return -1;
  if (tuple_length != 7)
    return metric_error(ctx, key, "invalid");

  double v[7];
  for (uint32_t i = 0; i < 7; i++) {
    JSValue value = JS_GetPropertyUint32(ctx, tuple, i);
    if (JS_IsException(value))
      return -1;
    bool integer = ogm_canvas_safe_integer(ctx, value, &v[i]);
    JS_FreeValue(ctx, value);
    if (!integer)
      return metric_error(ctx, key, "invalid");
  }

  if (v[0] < 0 || v[1] < 0 || v[2] < 0 || v[3] < 0 || v[6] < 0 ||
      v[0] + v[2] > w || v[1] + v[3] > h)
    return metric_error(ctx, key, "out-of-bounds");
  *out = (ogm_glyph_t){.codepoint = codepoint, .x = (int)v[0], .y = (int)v[1],
                       .w = (int)v[2], .h = (int)v[3], .offset_x = v[4],
                       .offset_y = v[5], .advance = v[6]};
  return 0;
}

static int read_glyphs(JSContext *ctx, JSValueConst glyphs, int w, int h,
                       ogm_font_t *font) {
  JSPropertyEnum *keys = NULL;
  uint32_t count = 0;
  if (JS_GetOwnPropertyNames(ctx, &keys, &count, glyphs,
                             JS_GPN_STRING_MASK | JS_GPN_ENUM_ONLY) < 0)
    return -1;
  int status = -1;
  if (count) {
    font->glyphs = js_calloc(ctx, count, sizeof(*font->glyphs));
    if (!font->glyphs)
      goto done;
  }
  font->glyph_count = count;
  for (uint32_t i = 0; i < count; i++) {
    JSValue tuple = JS_GetProperty(ctx, glyphs, keys[i].atom);
    if (JS_IsException(tuple))
      goto done;
    JSValue key = JS_AtomToValue(ctx, keys[i].atom);
    int parsed = JS_IsException(key)
                     ? -1
                     : read_glyph(ctx, key, tuple, w, h, &font->glyphs[i]);
    JS_FreeValue(ctx, key);
    JS_FreeValue(ctx, tuple);
    if (parsed < 0)
      goto done;
  }
  if (count > 1)
    qsort(font->glyphs, count, sizeof(*font->glyphs), ogm_glyph_compare);
  status = 0;

done:
  JS_FreePropertyEnum(ctx, keys, count);
  return status;
}

void ogm_canvas_free_fonts(JSRuntime *rt, ogm_canvas_font_t *font) {
  while (font) {
    ogm_canvas_font_t *next = font->next;
    JS_FreeValueRT(rt, font->atlas);
    js_free_rt(rt, font->metrics.glyphs);
    js_free_rt(rt, font->family);
    js_free_rt(rt, font);
    font = next;
  }
}

void ogm_canvas_mark_fonts(JSRuntime *rt, const ogm_canvas_font_t *font,
                           JS_MarkFunc *mark) {
  for (; font; font = font->next)
    JS_MarkValue(rt, font->atlas, mark);
}

static const ogm_canvas_font_t *find_font(const ogm_canvas_t *canvas,
                                         const char *name) {
  for (const ogm_canvas_font_t *font = canvas->fonts; font; font = font->next) {
    if (strcmp(font->family, name) == 0)
      return font;
  }
  return NULL;
}

JSValue ogm_canvas_register_font(JSContext *ctx, JSValueConst this_val, int argc,
                                JSValueConst *argv, int magic,
                                JSValueConst *data) {
  (void)this_val;
  (void)magic;
  ogm_canvas_t *canvas = ogm_canvas_state(data[0]);
  JSValueConst definition = argc > 0 ? argv[0] : JS_UNDEFINED;
  JSValueConst atlas = argc > 1 ? argv[1] : JS_UNDEFINED;
  ogm_canvas_font_t *font = js_mallocz(ctx, sizeof(*font));
  if (!font)
    return JS_EXCEPTION;
  font->atlas = JS_UNDEFINED;

  JSValue glyphs = JS_UNDEFINED;
  if (read_metadata(ctx, definition, font, &glyphs) < 0)
    goto fail;
  const ogm_image_t *image = ogm_image_get(ctx, atlas);
  if (!image) {
    font_error(ctx, "needs a bitmap atlas");
    goto fail;
  }
  if (read_glyphs(ctx, glyphs, image->fb.w, image->fb.h, &font->metrics) < 0)
    goto fail;
  if (find_font(canvas, font->family)) {
    JS_ThrowTypeError(ctx, "mini subset: registerBitmapFont() already registered %s",
                      font->family);
    goto fail;
  }
  JS_FreeValue(ctx, glyphs);
  font->atlas = JS_DupValue(ctx, atlas);
  font->next = canvas->fonts;
  canvas->fonts = font;
  if (!canvas->default_font)
    canvas->default_font = font;
  return JS_UNDEFINED;

fail:
  JS_FreeValue(ctx, glyphs);
  ogm_canvas_free_fonts(JS_GetRuntime(ctx), font);
  return JS_EXCEPTION;
}

static const ogm_canvas_font_t *selected_font(const ogm_canvas_t *canvas) {
  return canvas->current.font ? canvas->current.font : canvas->default_font;
}

static const char *const alignments[] = {"start", "left", "center", "right"};
static const char *const baselines[] = {"alphabetic", "top", "middle"};

JSValue ogm_canvas_get_text(JSContext *ctx, const ogm_canvas_t *canvas, int key) {
  if (key == OGM_TEXT_ALIGN)
    return JS_NewString(ctx, alignments[canvas->current.align]);
  if (key == OGM_TEXT_BASELINE)
    return JS_NewString(ctx, baselines[canvas->current.baseline]);
  const ogm_canvas_font_t *font = selected_font(canvas);
  if (!font)
    return JS_NewString(ctx, "");
  size_t capacity = strlen(font->family) + 32;
  char *style = js_malloc(ctx, capacity);
  if (!style)
    return JS_EXCEPTION;
  snprintf(style, capacity, "%.0fpx %s",
           font->metrics.size * canvas->current.font_scale, font->family);
  JSValue result = JS_NewString(ctx, style);
  js_free(ctx, style);
  return result;
}

static bool select_font(ogm_canvas_t *canvas, const char *text) {
  if (*text < '1' || *text > '9')
    return false;
  double size = 0;
  while (*text >= '0' && *text <= '9') {
    size = size * 10 + (*text++ - '0');
    if (size >= 0x1p53)
      return false;
  }
  if (strncmp(text, "px ", 3) != 0)
    return false;
  const ogm_canvas_font_t *font = find_font(canvas, text + 3);
  if (!font || (int64_t)size % (int64_t)font->metrics.size != 0)
    return false;
  canvas->current.font = font;
  canvas->current.font_scale = size / font->metrics.size;
  return true;
}

static bool read_align(ogm_canvas_t *canvas, const char *text) {
  for (size_t i = 0; i < sizeof(alignments) / sizeof(*alignments); i++) {
    if (strcmp(text, alignments[i]) == 0) {
      canvas->current.align = (ogm_text_align_t)i;
      return true;
    }
  }
  return false;
}

static bool read_baseline(ogm_canvas_t *canvas, const char *text) {
  for (size_t i = 0; i < sizeof(baselines) / sizeof(*baselines); i++) {
    if (strcmp(text, baselines[i]) == 0) {
      canvas->current.baseline = (ogm_text_baseline_t)i;
      return true;
    }
  }
  return false;
}

JSValue ogm_canvas_set_text(JSContext *ctx, ogm_canvas_t *canvas, int key,
                            JSValueConst value) {
  if (JS_IsString(value)) {
    size_t length;
    const char *text = JS_ToCStringLen(ctx, &length, value);
    if (!text)
      return JS_EXCEPTION;
    bool ok = false;
    if (strlen(text) == length) {
      if (key == OGM_FONT)
        ok = select_font(canvas, text);
      else if (key == OGM_TEXT_ALIGN)
        ok = read_align(canvas, text);
      else
        ok = read_baseline(canvas, text);
    }
    JS_FreeCString(ctx, text);
    if (ok)
      return JS_UNDEFINED;
  }
  if (key == OGM_TEXT_ALIGN)
    return JS_ThrowTypeError(ctx, "mini subset: textAlign needs start, left, center or right");
  if (key == OGM_TEXT_BASELINE)
    return JS_ThrowTypeError(ctx, "mini subset: textBaseline needs top, middle or alphabetic");
  return JS_ThrowTypeError(ctx, "mini subset: font needs an integer size multiple of a registered bitmap font");
}

JSValue ogm_canvas_fill_text(JSContext *ctx, ogm_canvas_t *canvas, int argc,
                             JSValueConst *argv) {
  if (argc != 3)
    return JS_ThrowTypeError(ctx, "mini subset: fillText requires 3 arguments");
  double x, y;
  if (!JS_IsString(argv[0]) || !ogm_canvas_safe_integer(ctx, argv[1], &x) ||
      !ogm_canvas_safe_integer(ctx, argv[2], &y))
    return JS_ThrowTypeError(ctx, "mini subset: fillText() needs text and integer x and y coordinates");
  const ogm_canvas_font_t *font = selected_font(canvas);
  if (!font)
    return JS_ThrowTypeError(ctx, "mini subset: fillText() needs a registered bitmap font");
  const ogm_image_t *atlas = ogm_image_get(ctx, font->atlas);
  if (!atlas)
    return JS_ThrowTypeError(ctx, "mini subset: fillText() needs an open bitmap atlas");
  size_t length;
  const char *text = JS_ToCStringLen(ctx, &length, argv[0]);
  if (!text)
    return JS_EXCEPTION;
  ogm_draw_text(canvas->fb, &canvas->current, &font->metrics, atlas, text,
                length, x, y);
  JS_FreeCString(ctx, text);
  return JS_UNDEFINED;
}
