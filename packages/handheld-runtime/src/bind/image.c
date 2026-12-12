#include "image.h"

#include <errno.h>
#include <inttypes.h>
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "runtime.h"
#include "subset_gen.h"

// At the Mini edge limit, even a 16-bit RGBA PNG needs about 2 MiB for
// filtered pixels. Bound stb's allocations, including inflation of bad IDAT.
enum { DECODE_ALLOCATION_CAP = 8 * 1024 * 1024, DEFAULT_IMAGE_KB = 24 * 1024 };

static void *decode_malloc(size_t bytes) {
  return bytes <= DECODE_ALLOCATION_CAP ? malloc(bytes) : NULL;
}

static void *decode_realloc(void *ptr, size_t bytes) {
  return bytes <= DECODE_ALLOCATION_CAP ? realloc(ptr, bytes) : NULL;
}

#define STBI_ONLY_PNG
#define STBI_NO_STDIO
#define STBI_NO_LINEAR
#define STBI_NO_HDR
#define STBI_MAX_DIMENSIONS OGM_MINI_MAX_IMAGE_EDGE
#define STBI_MALLOC(bytes) decode_malloc(bytes)
#define STBI_REALLOC(ptr, bytes) decode_realloc(ptr, bytes)
#define STBI_FREE(ptr) free(ptr)
#define STB_IMAGE_IMPLEMENTATION
#include "stb_image.h"

const ogm_image_t *ogm_image_get(JSContext *ctx, JSValueConst value) {
  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  const ogm_image_t *image = JS_GetOpaque(value, rt->image_class);
  return image && image->fb.px ? image : NULL;
}

static void release_pixels(ogm_rt_t *rt, ogm_image_t *image) {
  if (!image->fb.px)
    return;
  rt->image_bytes -= (size_t)image->fb.w * image->fb.h * sizeof(uint32_t);
  stbi_image_free(image->fb.px);
  image->fb = (ogm_fb_t){0};
}

static void finalize_bitmap(JSRuntime *js, JSValueConst value) {
  ogm_rt_t *rt = JS_GetRuntimeOpaque(js);
  ogm_image_t *image = JS_GetOpaque(value, rt->image_class);
  if (image) {
    release_pixels(rt, image);
    js_free_rt(js, image);
  }
}

static ogm_image_t *bitmap_this(JSContext *ctx, JSValueConst value) {
  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  return JS_GetOpaque2(ctx, value, rt->image_class);
}

static JSValue bitmap_width(JSContext *ctx, JSValueConst value) {
  const ogm_image_t *image = bitmap_this(ctx, value);
  return image ? JS_NewInt32(ctx, image->fb.w) : JS_EXCEPTION;
}

static JSValue bitmap_height(JSContext *ctx, JSValueConst value) {
  const ogm_image_t *image = bitmap_this(ctx, value);
  return image ? JS_NewInt32(ctx, image->fb.h) : JS_EXCEPTION;
}

static JSValue bitmap_close(JSContext *ctx, JSValueConst value, int argc,
                            JSValueConst *argv) {
  (void)argc;
  (void)argv;
  ogm_image_t *image = bitmap_this(ctx, value);
  if (!image)
    return JS_EXCEPTION;
  release_pixels(JS_GetContextOpaque(ctx), image);
  return JS_UNDEFINED;
}

static bool path_char(char ch) {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') ||
         (ch >= '0' && ch <= '9') || ch == '_' || ch == '.' || ch == '-';
}

static bool png_path(const char *path, size_t length) {
  if (length < 5 || !path_char(path[0]))
    return false;
  const char *ext = path + length - 4;
  if (ext[0] != '.' || (ext[1] != 'p' && ext[1] != 'P') ||
      (ext[2] != 'n' && ext[2] != 'N') || (ext[3] != 'g' && ext[3] != 'G'))
    return false;
  const char *segment = path;
  for (const char *p = path; p < path + length; p++) {
    if (*p == '/') {
      if (p - segment == 2 && segment[0] == '.' && segment[1] == '.')
        return false;
      segment = p + 1;
    } else if (!path_char(*p)) {
      return false;
    }
  }
  return true;
}

static uint32_t read_be32(const uint8_t *bytes) {
  return (uint32_t)bytes[0] << 24 | (uint32_t)bytes[1] << 16 |
         (uint32_t)bytes[2] << 8 | bytes[3];
}

static JSValue image_error(JSContext *ctx, JSValue error, const char *prefix,
                           const char *path, const char *suffix) {
  if (JS_IsException(error))
    return error;
  size_t length = strlen(prefix) + strlen(path) + strlen(suffix);
  char *message = js_malloc(ctx, length + 1);
  if (!message) {
    JS_FreeValue(ctx, error);
    return JS_EXCEPTION;
  }
  snprintf(message, length + 1, "%s%s%s", prefix, path, suffix);
  JSValue result = ogm_throw_message(ctx, error, message, length);
  js_free(ctx, message);
  return result;
}

static JSValue decode_png(JSContext *ctx, const char *path,
                          JSValueConst buffer) {
  static const uint8_t signature[] = {
      0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a,
      0,    0,   0,   13,  'I',  'H',  'D',  'R',
  };
  size_t length;
  const uint8_t *bytes = JS_GetArrayBuffer(ctx, &length, buffer);
  if (!bytes)
    return JS_EXCEPTION;
  if (length < 24 || memcmp(bytes, signature, sizeof(signature)))
    return image_error(ctx, JS_NewTypeError(ctx, "%s", ""),
                       "mini subset: loadImage ", path, " must contain a PNG image");
  uint32_t width = read_be32(bytes + 16);
  uint32_t height = read_be32(bytes + 20);
  if (width > OGM_MINI_MAX_IMAGE_EDGE || height > OGM_MINI_MAX_IMAGE_EDGE) {
    char detail[80];
    snprintf(detail, sizeof(detail), " is %" PRIu32 "x%" PRIu32 " and exceeds %d px",
             width, height, OGM_MINI_MAX_IMAGE_EDGE);
    return image_error(ctx, JS_NewRangeError(ctx, "%s", ""),
                       "mini subset: loadImage ", path, detail);
  }

  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  size_t size = (size_t)width * height * sizeof(uint32_t);
  if (size > rt->image_limit - rt->image_bytes)
    return image_error(ctx, JS_NewRangeError(ctx, "%s", ""),
                       "mini subset: image memory limit exceeded loading ", path, "");
  int w, h, channels;
  uint8_t *rgba =
      length <= INT_MAX
          ? stbi_load_from_memory(bytes, (int)length, &w, &h, &channels, 4)
          : NULL;
  if (!rgba || w != (int)width || h != (int)height) {
    stbi_image_free(rgba);
    return image_error(ctx, JS_NewTypeError(ctx, "%s", ""),
                       "mini subset: loadImage ", path, " has invalid PNG pixels");
  }

  JSValue bitmap = JS_NewObjectClass(ctx, rt->image_class);
  if (JS_IsException(bitmap)) {
    stbi_image_free(rgba);
    return bitmap;
  }
  ogm_image_t *image = js_malloc(ctx, sizeof(*image));
  if (!image) {
    JS_FreeValue(ctx, bitmap);
    stbi_image_free(rgba);
    return JS_EXCEPTION;
  }
  uint32_t *pixels = (uint32_t *)rgba;
  bool opaque = true;
  for (size_t i = 0; i < size / sizeof(*pixels); i++) {
    const uint8_t *p = rgba + i * sizeof(*pixels);
    uint32_t argb = (uint32_t)p[3] << 24 | (uint32_t)p[0] << 16 |
                    (uint32_t)p[1] << 8 | p[2];
    opaque &= p[3] == 255;
    pixels[i] = ogm_gfx_premultiply(argb);
  }
  *image = (ogm_image_t){.fb = {w, h, pixels}, .opaque = opaque};
  rt->image_bytes += size;
  JS_SetOpaque(bitmap, image);
  return bitmap;
}

static JSValue read_bitmap(JSContext *ctx, JSValueConst value) {
  const char *path_error =
      "mini subset: loadImage requires a bundle-relative PNG path";
  if (!JS_IsString(value))
    return JS_ThrowTypeError(ctx, "%s", path_error);
  size_t length;
  const char *path = JS_ToCStringLen(ctx, &length, value);
  if (!path)
    return JS_EXCEPTION;
  JSValue result;
  if (!png_path(path, length)) {
    result = JS_ThrowTypeError(ctx, "%s", path_error);
  } else {
    JSValue buffer = ogm_read_bundle_asset(ctx, path);
    if (JS_IsNull(buffer))
      result = image_error(ctx, JS_NewPlainError(ctx, "%s", ""),
                           "mini subset: loadImage ", path, " failed with HTTP 404");
    else
      result = JS_IsException(buffer) ? buffer : decode_png(ctx, path, buffer);
    JS_FreeValue(ctx, buffer);
  }
  JS_FreeCString(ctx, path);
  return result;
}

static JSValue load_image(JSContext *ctx, JSValueConst this_val, int argc,
                          JSValueConst *argv) {
  (void)this_val;
  JSValue settle[2];
  JSValue promise = JS_NewPromiseCapability(ctx, settle);
  if (JS_IsException(promise))
    return promise;
  JSValue image = read_bitmap(ctx, argc ? argv[0] : JS_UNDEFINED);
  bool rejected = JS_IsException(image);
  if (rejected)
    image = JS_GetException(ctx);
  JSValue status = JS_Call(ctx, settle[rejected], JS_UNDEFINED, 1, &image);
  JS_FreeValue(ctx, settle[0]);
  JS_FreeValue(ctx, settle[1]);
  JS_FreeValue(ctx, image);
  if (JS_IsException(status)) {
    JS_FreeValue(ctx, promise);
    return status;
  }
  JS_FreeValue(ctx, status);
  return promise;
}

static JSValue image_bytes(JSContext *ctx, JSValueConst this_val, int argc,
                           JSValueConst *argv) {
  (void)this_val;
  (void)argc;
  (void)argv;
  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  return JS_NewInt64(ctx, (int64_t)rt->image_bytes);
}

int ogm_install_images(ogm_rt_t *rt) {
  JSContext *ctx = rt->ctx;
  const char *limit = getenv("OGM_IMAGE_KB");
  uintmax_t kb = DEFAULT_IMAGE_KB;
  if (limit) {
    char *end;
    errno = 0;
    kb = strtoumax(limit, &end, 10);
    if (*limit < '0' || *limit > '9' || *end || errno || !kb ||
        kb > INT64_MAX / 1024u || kb > SIZE_MAX / 1024u) {
      JS_ThrowRangeError(
          ctx, "ogmrt: OGM_IMAGE_KB must be a positive integer in range");
      return -1;
    }
  }
  rt->image_limit = (size_t)kb * 1024u;
  const JSClassDef bitmap_class = {.class_name = "ImageBitmap",
                                   .finalizer = finalize_bitmap};
  JS_NewClassID(rt->js, &rt->image_class);
  if (JS_NewClass(rt->js, rt->image_class, &bitmap_class) < 0) {
    JS_ThrowOutOfMemory(ctx);
    return -1;
  }
  JSValue prototype = JS_NewObject(ctx);
  if (JS_IsException(prototype))
    return -1;
  static const JSCFunctionListEntry members[] = {
      JS_CGETSET_DEF("width", bitmap_width, NULL),
      JS_CGETSET_DEF("height", bitmap_height, NULL),
      JS_CFUNC_DEF("close", 0, bitmap_close),
  };
  if (JS_SetPropertyFunctionList(ctx, prototype, members,
                                 sizeof(members) / sizeof(*members)) < 0) {
    JS_FreeValue(ctx, prototype);
    return -1;
  }
  JS_SetClassProto(ctx, rt->image_class, prototype);
  if (ogm_set_js_prop(ctx, rt->api, "loadImage",
                      JS_NewCFunction(ctx, load_image, "loadImage", 1)) < 0 ||
      ogm_set_js_prop(ctx, rt->api, "__imageBytes",
                      JS_NewCFunction(ctx, image_bytes, "__imageBytes", 0)) < 0)
    return -1;
  return 0;
}
