#define _POSIX_C_SOURCE 200809L
#include "present_internal.h"

#include <dlfcn.h>
#include <limits.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* SDL2's public C ABI. The Miyoo sysroot supplies only SDL 1.2 headers. */
typedef struct SDL_Window SDL_Window;
typedef struct SDL_Surface SDL_Surface;
typedef struct SDL_Rect SDL_Rect;

enum {
  SDL_INIT_VIDEO = 0x20,
  SDL_WINDOW_FULLSCREEN_DESKTOP = 0x1001,
  SDL_WINDOWPOS_UNDEFINED = 0x1fff0000,
  SDL_LASTEVENT = 0xffff,
};

typedef struct {
  ogm_present present;
  void *lib;
  SDL_Window *window;
  bool init_attempted;
  int (*init)(uint32_t);
  void (*quit)(void);
  const char *(*error)(void);
  const char *(*video_driver)(void);
  SDL_Window *(*create_window)(const char *, int, int, int, int, uint32_t);
  void (*destroy_window)(SDL_Window *);
  void (*window_size)(SDL_Window *, int *, int *);
  SDL_Surface *(*window_surface)(SDL_Window *);
  int (*update_surface)(SDL_Window *);
  SDL_Surface *(*create_surface_from)(void *, int, int, int, int, uint32_t,
                                      uint32_t, uint32_t, uint32_t);
  void (*free_surface)(SDL_Surface *);
  int (*blit)(SDL_Surface *, const SDL_Rect *, SDL_Surface *, SDL_Rect *);
  void (*pump_events)(void);
  void (*flush_events)(uint32_t, uint32_t);
} sdl2_present;

static const char soname[] = "libSDL2-2.0.so.0";

static void *open_sdl2(void) {
  const char *runtime = getenv("OGM_RUNTIME");
  if (runtime && *runtime) {
    char path[4096];
    int len = snprintf(path, sizeof(path), "%s/lib/%s", runtime, soname);
    if (len > 0 && (size_t)len < sizeof(path)) {
      void *lib = dlopen(path, RTLD_NOW | RTLD_LOCAL);
      if (lib)
        return lib;
    }
  }

  const char *firmware[] = {
      "/mnt/SDCARD/spruce/miyoomini/lib/libSDL2-2.0.so.0",
      "/mnt/SDCARD/.tmp_update/lib/parasyte/libSDL2-2.0.so.0",
      soname,
  };
  for (size_t i = 0; i < sizeof(firmware) / sizeof(firmware[0]); i++) {
    void *lib = dlopen(firmware[i], RTLD_NOW | RTLD_LOCAL);
    if (lib)
      return lib;
  }
  return NULL;
}

static void sdl2_close(ogm_present *present) {
  sdl2_present *sdl = (sdl2_present *)present;
  if (sdl->window)
    sdl->destroy_window(sdl->window);
  if (sdl->init_attempted)
    sdl->quit();
  if (sdl->lib)
    dlclose(sdl->lib);
}

static int sdl2_frame(ogm_present *present, const uint16_t *src) {
  sdl2_present *sdl = (sdl2_present *)present;
  sdl->pump_events();
  sdl->flush_events(0, SDL_LASTEVENT);

  SDL_Surface *screen = sdl->window_surface(sdl->window);
  if (!screen)
    goto fail;
  /* SDL's software blitter handles surface locking, pitch and conversion. */
  SDL_Surface *frame = sdl->create_surface_from(
      (void *)src, present->w, present->h, 16, present->w * (int)sizeof(*src),
      0xf800, 0x07e0, 0x001f, 0);
  if (!frame)
    goto fail;
  int result = sdl->blit(frame, NULL, screen, NULL);
  sdl->free_surface(frame);
  if (result == 0 && sdl->update_surface(sdl->window) == 0)
    return 0;

fail:
  fprintf(stderr, "present: SDL2 frame failed: %s\n", sdl->error());
  return -1;
}

ogm_present *present_sdl2_open(void) {
  sdl2_present *sdl = calloc(1, sizeof(*sdl));
  if (!sdl)
    return NULL;
  sdl->present.close = sdl2_close;

  sdl->lib = open_sdl2();
  const char *failure;
  if (!sdl->lib) {
    failure = dlerror();
    goto fail;
  }

#define LOAD_SDL(member, name)                                                 \
  do {                                                                         \
    void *address = dlsym(sdl->lib, name);                                     \
    if (!address) {                                                            \
      failure = dlerror();                                                     \
      goto fail;                                                               \
    }                                                                          \
    _Static_assert(sizeof(sdl->member) == sizeof(address), "dlsym ABI");       \
    memcpy(&sdl->member, &address, sizeof(address));                           \
  } while (0)
  LOAD_SDL(init, "SDL_Init");
  LOAD_SDL(quit, "SDL_Quit");
  LOAD_SDL(error, "SDL_GetError");
  LOAD_SDL(video_driver, "SDL_GetCurrentVideoDriver");
  LOAD_SDL(create_window, "SDL_CreateWindow");
  LOAD_SDL(destroy_window, "SDL_DestroyWindow");
  LOAD_SDL(window_size, "SDL_GetWindowSize");
  LOAD_SDL(window_surface, "SDL_GetWindowSurface");
  LOAD_SDL(update_surface, "SDL_UpdateWindowSurface");
  LOAD_SDL(create_surface_from, "SDL_CreateRGBSurfaceFrom");
  LOAD_SDL(free_surface, "SDL_FreeSurface");
  LOAD_SDL(blit, "SDL_UpperBlit");
  LOAD_SDL(pump_events, "SDL_PumpEvents");
  LOAD_SDL(flush_events, "SDL_FlushEvents");
#undef LOAD_SDL

  sdl->init_attempted = true;
  if (sdl->init(SDL_INIT_VIDEO) != 0) {
    failure = sdl->error();
    goto fail;
  }
  const char *driver = sdl->video_driver();
  uint32_t flags = driver && strcmp(driver, "mmiyoo") == 0
                       ? SDL_WINDOW_FULLSCREEN_DESKTOP
                       : 0;
  sdl->window = sdl->create_window("OGM", SDL_WINDOWPOS_UNDEFINED,
                                   SDL_WINDOWPOS_UNDEFINED, 640, 480, flags);
  if (!sdl->window || !sdl->window_surface(sdl->window)) {
    failure = sdl->error();
    goto fail;
  }
  sdl->window_size(sdl->window, &sdl->present.w, &sdl->present.h);
  if (sdl->present.w <= 0 || sdl->present.w > INT_MAX / 2 ||
      sdl->present.h <= 0) {
    failure = "invalid display size";
    goto fail;
  }
  sdl->present.rotate180 = present_rotation(0);
  sdl->present.frame = sdl2_frame;
  return &sdl->present;

fail:
  fprintf(stderr, "present: SDL2 unavailable (%s), using fbdev\n",
          failure ? failure : "unknown error");
  present_close(&sdl->present);
  return NULL;
}
