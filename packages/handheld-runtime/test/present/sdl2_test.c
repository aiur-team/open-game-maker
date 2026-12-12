#define _GNU_SOURCE
#include "present_internal.h"

#include <dlfcn.h>
#include <stdio.h>
#include <stdlib.h>

int main(void) {
  /* Keep compatibility libraries mapped so their process globals stay visible
     to LeakSanitizer while exercising the presenter's resource cleanup. */
  void *lib = dlopen("libSDL2-2.0.so.0", RTLD_NOW | RTLD_LOCAL | RTLD_NODELETE);
  if (!lib) {
    fprintf(stderr, "skipped: SDL2 unavailable (%s)\n", dlerror());
    return 77;
  }
  dlclose(lib);
  if (setenv("SDL_VIDEODRIVER", "dummy", 1) != 0 ||
      setenv("OGM_ROTATE", "0", 1) != 0 || unsetenv("OGM_RUNTIME") != 0)
    return 1;

  ogm_present *present = present_sdl2_open();
  if (!present)
    return 1;
  int w, h, rotate;
  present_info(present, &w, &h, &rotate);
  if (w != 640 || h != 480 || rotate != 0) {
    fprintf(stderr, "unexpected dummy display: %dx%d (rotate: %d)\n", w, h,
            rotate);
    present_close(present);
    return 1;
  }
  uint16_t *pixels = calloc((size_t)w * h, sizeof(*pixels));
  if (!pixels) {
    present_close(present);
    return 1;
  }
  pixels[0] = 0xf800;
  pixels[w * h - 1] = 0x001f;
  int result = present_frame(present, pixels);
  present_close(present);
  free(pixels);
  return result != 0;
}
