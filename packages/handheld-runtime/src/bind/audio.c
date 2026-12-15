#define _POSIX_C_SOURCE 200809L

#include <math.h>
#include <string.h>
#include <unistd.h>

#include "mix.h"
#include "mp3.h"
#include "runtime.h"

extern const unsigned char ogm_audio_js[];
extern const size_t ogm_audio_js_len;

static ogm_mix_t *mixer(JSContext *ctx) {
  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  return rt->mix;
}

static FILE *open_audio(JSContext *ctx, JSValueConst path) {
  int fd = ogm_open_bundle_asset(ctx, path, "audio", NULL);
  if (fd < 0) {
    if (!JS_HasException(ctx))
      JS_ThrowTypeError(ctx, "ogm audio: could not open bundle audio file");
    return NULL;
  }
  FILE *file = fdopen(fd, "rb");
  if (!file) {
    close(fd);
    JS_ThrowTypeError(ctx, "ogm audio: could not open audio stream");
  }
  return file;
}

static const char *audio_id(JSContext *ctx, JSValueConst value) {
  size_t length;
  const char *id = JS_ToCStringLen(ctx, &length, value);
  if (id && (!length || strlen(id) != length)) {
    JS_FreeCString(ctx, id);
    JS_ThrowTypeError(ctx, "ogm audio: invalid effect id");
    return NULL;
  }
  return id;
}

static JSValue load_result(JSContext *ctx, int result, const char *id,
                           size_t attempted_bytes) {
  if (result == OGM_EAUDIO_BUDGET) {
    char message[512];
    const double mib = 1024.0 * 1024.0;
    snprintf(message, sizeof(message),
             "ogm audio: decoded SFX %.2f MB would exceed %.2f MB loading '%s'",
             attempted_bytes / mib, OGM_SFX_BYTES / mib, id);
    return JS_NewString(ctx, message);
  }
  if (result == OGM_EAUDIO_MEMORY)
    return JS_ThrowOutOfMemory(ctx);
  return result ? JS_ThrowTypeError(ctx, "ogm audio: could not decode '%s'", id)
                : JS_UNDEFINED;
}

static JSValue load(JSContext *ctx, JSValueConst self, int argc,
                    JSValueConst *argv) {
  (void)self;
  (void)argc;
  const char *id = audio_id(ctx, argv[0]);
  if (!id)
    return JS_EXCEPTION;
  FILE *file = open_audio(ctx, argv[1]);
  size_t attempted = 0;
  JSValue value = JS_EXCEPTION;
  if (file) {
    int result = ogm_mix_load(mixer(ctx), id, file, &attempted);
    value = load_result(ctx, result, id, attempted);
  }
  JS_FreeCString(ctx, id);
  return value;
}

static JSValue load_pcm(JSContext *ctx, JSValueConst self, int argc,
                        JSValueConst *argv) {
  (void)self;
  (void)argc;
  double hz;
  if (JS_ToFloat64(ctx, &hz, argv[2]) < 0)
    return JS_EXCEPTION;
  if (!isfinite(hz) || hz < 1 || hz > UINT32_MAX || trunc(hz) != hz ||
      JS_GetTypedArrayType(argv[1]) != JS_TYPED_ARRAY_FLOAT32)
    return JS_ThrowTypeError(
        ctx,
        "ogm audio: loadPcm requires Float32Array and an integer sample rate");

  const char *id = audio_id(ctx, argv[0]);
  if (!id)
    return JS_EXCEPTION;
  size_t offset, bytes;
  JSValue buffer = JS_GetTypedArrayBuffer(ctx, argv[1], &offset, &bytes, NULL);
  JSValue value = JS_EXCEPTION;
  if (!JS_IsException(buffer)) {
    size_t capacity;
    const uint8_t *data = JS_GetArrayBuffer(ctx, &capacity, buffer);
    if (data && offset <= capacity && bytes <= capacity - offset) {
      size_t attempted = 0;
      int result =
          ogm_mix_load_pcm(mixer(ctx), id, (const float *)(data + offset),
                           bytes / sizeof(float), (uint32_t)hz, &attempted);
      value = load_result(ctx, result, id, attempted);
    } else if (!JS_HasException(ctx)) {
      value = JS_ThrowTypeError(ctx, "ogm audio: invalid PCM view");
    }
    JS_FreeValue(ctx, buffer);
  }
  JS_FreeCString(ctx, id);
  return value;
}

static JSValue play(JSContext *ctx, JSValueConst self, int argc,
                    JSValueConst *argv) {
  (void)self;
  (void)argc;
  double vol, rate, pan, at;
  int32_t bus;
  if (JS_ToFloat64(ctx, &vol, argv[1]) < 0 ||
      JS_ToFloat64(ctx, &rate, argv[2]) < 0 ||
      JS_ToFloat64(ctx, &pan, argv[3]) < 0 ||
      JS_ToInt32(ctx, &bus, argv[4]) < 0 || JS_ToFloat64(ctx, &at, argv[5]) < 0)
    return JS_EXCEPTION;
  const char *id = audio_id(ctx, argv[0]);
  if (!id)
    return JS_EXCEPTION;
  uint32_t voice = ogm_mix_play(mixer(ctx), id, vol, rate, pan, bus, at);
  JS_FreeCString(ctx, id);
  return JS_NewUint32(ctx, voice);
}

static JSValue stop(JSContext *ctx, JSValueConst self, int argc,
                    JSValueConst *argv) {
  (void)self;
  uint32_t voice;
  if (argc && JS_ToUint32(ctx, &voice, argv[0]) < 0)
    return JS_EXCEPTION;
  if (argc)
    ogm_mix_stop(mixer(ctx), voice);
  return JS_UNDEFINED;
}

static JSValue stop_all(JSContext *ctx, JSValueConst self, int argc,
                        JSValueConst *argv) {
  (void)self;
  (void)argc;
  (void)argv;
  ogm_mix_stop_all(mixer(ctx));
  return JS_UNDEFINED;
}

static JSValue music(JSContext *ctx, JSValueConst self, int argc,
                     JSValueConst *argv) {
  (void)self;
  (void)argc;
  double vol, fade, start = 0, end = 0;
  bool has_loop = !JS_IsUndefined(argv[3]) || !JS_IsUndefined(argv[4]);
  if (JS_ToFloat64(ctx, &vol, argv[1]) < 0 ||
      JS_ToFloat64(ctx, &fade, argv[2]) < 0 ||
      (has_loop && (JS_ToFloat64(ctx, &start, argv[3]) < 0 ||
                    JS_ToFloat64(ctx, &end, argv[4]) < 0)))
    return JS_EXCEPTION;
  FILE *file = JS_IsNull(argv[0]) ? NULL : open_audio(ctx, argv[0]);
  if (!file && !JS_IsNull(argv[0]))
    return JS_EXCEPTION;
  int result = ogm_mix_music(mixer(ctx), file, vol, fade, has_loop, start, end,
                             JS_ToBool(ctx, argv[5]));
  if (result == OGM_EAUDIO_MEMORY)
    return JS_ThrowOutOfMemory(ctx);
  return result ? JS_ThrowTypeError(ctx, "ogm audio: could not stream MP3")
                : JS_UNDEFINED;
}

static JSValue set_gain(JSContext *ctx, JSValueConst self, int argc,
                        JSValueConst *argv) {
  (void)self;
  (void)argc;
  int32_t target;
  double gain;
  if (JS_ToInt32(ctx, &target, argv[0]) < 0 ||
      JS_ToFloat64(ctx, &gain, argv[1]) < 0)
    return JS_EXCEPTION;
  ogm_mix_set_gain(mixer(ctx), target, gain);
  return JS_UNDEFINED;
}

static JSValue duck(JSContext *ctx, JSValueConst self, int argc,
                    JSValueConst *argv) {
  (void)self;
  (void)argc;
  double amount, tc;
  if (JS_ToFloat64(ctx, &amount, argv[0]) < 0 ||
      JS_ToFloat64(ctx, &tc, argv[1]) < 0)
    return JS_EXCEPTION;
  ogm_mix_duck(mixer(ctx), amount, tc);
  return JS_UNDEFINED;
}

static JSValue stats(JSContext *ctx, JSValueConst self, int argc,
                     JSValueConst *argv) {
  (void)self;
  (void)argc;
  (void)argv;
  ogm_audio_stats_t info = ogm_mix_stats(mixer(ctx));
  JSValue obj = JS_NewObject(ctx);
  if (JS_IsException(obj))
    return obj;
  if (ogm_set_js_prop(ctx, obj, "sfxBytes",
                      JS_NewFloat64(ctx, info.sfx_bytes)) < 0 ||
      ogm_set_js_prop(ctx, obj, "voices", JS_NewUint32(ctx, info.voices)) < 0 ||
      ogm_set_js_prop(ctx, obj, "streams", JS_NewUint32(ctx, info.streams)) < 0 ||
      ogm_set_js_prop(ctx, obj, "musicPlaying",
                      JS_NewBool(ctx, info.music_playing)) < 0) {
    JS_FreeValue(ctx, obj);
    return JS_EXCEPTION;
  }
  return obj;
}

static JSValue current_time(JSContext *ctx, JSValueConst self, int argc,
                            JSValueConst *argv) {
  (void)self;
  (void)argc;
  (void)argv;
  ogm_mix_t *mix = mixer(ctx);
  return JS_NewFloat64(ctx, (double)ogm_mix_frames(mix) / ogm_mix_hz(mix));
}

static void render_tick(void *user, uint32_t tick) {
  ogm_rt_t *rt = user;
  uint64_t hz = ogm_mix_hz(rt->mix);
  uint64_t end = ((uint64_t)tick + 1) * hz / 60;
  int frames = (int)(end - (uint64_t)tick * hz / 60);
  int16_t pcm[512 * 2];
  while (frames > 0) {
    int count = frames < 512 ? frames : 512;
    ogm_mix_render(rt->mix, rt->audio_sink ? pcm : NULL, count);
    if (rt->audio_sink)
      rt->audio_sink(rt->audio_user, pcm, count);
    frames -= count;
  }
}

int ogm_bind_audio(ogm_rt_t *rt) {
  JSContext *ctx = rt->ctx;
  rt->mix = ogm_mix_create(rt->audio_hz);
  if (!rt->mix) {
    JS_ThrowOutOfMemory(ctx);
    return -1;
  }
  static const JSCFunctionListEntry functions[] = {
      JS_CFUNC_DEF("load", 2, load),
      JS_CFUNC_DEF("loadPcm", 3, load_pcm),
      JS_CFUNC_DEF("play", 6, play),
      JS_CFUNC_DEF("stop", 1, stop),
      JS_CFUNC_DEF("stopAll", 0, stop_all),
      JS_CFUNC_DEF("music", 6, music),
      JS_CFUNC_DEF("setGain", 2, set_gain),
      JS_CFUNC_DEF("duck", 2, duck),
      JS_CFUNC_DEF("stats", 0, stats),
      JS_CFUNC_DEF("currentTime", 0, current_time),
  };
  JSValue native = JS_NewObject(ctx);
  if (JS_IsException(native))
    return -1;
  JSValue audio = JS_EXCEPTION;
  if (JS_SetPropertyFunctionList(ctx, native, functions,
                                 sizeof(functions) / sizeof(*functions)) == 0 &&
      ogm_set_js_prop(ctx, native, "hz",
                      JS_NewUint32(ctx, ogm_mix_hz(rt->mix))) >= 0) {
    JSValue wrap = JS_Eval(ctx, (const char *)ogm_audio_js, ogm_audio_js_len,
                           "ogm:audio", JS_EVAL_TYPE_GLOBAL);
    if (!JS_IsException(wrap)) {
      audio = JS_Call(ctx, wrap, JS_UNDEFINED, 1, &native);
      JS_FreeValue(ctx, wrap);
    }
  }
  JS_FreeValue(ctx, native);
  if (ogm_set_js_prop(ctx, rt->api, "audio", audio) < 0)
    return -1;
  ogm_rt_on_tick(rt, render_tick, rt);
  return 0;
}
