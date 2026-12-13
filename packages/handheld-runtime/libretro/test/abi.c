#include <stdio.h>
#include <stdlib.h>

#include <libretro.h>

static unsigned presented;
static uint32_t first_pixel;
static unsigned polls;
static bool allow_pixel_format = true;
static bool shutdown;

static void check(bool condition, const char *detail) {
  if (!condition) {
    fprintf(stderr, "libretro ABI: %s\n", detail);
    exit(1);
  }
}

static bool environment(unsigned command, void *data) {
  if (command == RETRO_ENVIRONMENT_SET_PIXEL_FORMAT) {
    check(*(const enum retro_pixel_format *)data == RETRO_PIXEL_FORMAT_XRGB8888,
          "expected XRGB8888 negotiation");
    return allow_pixel_format;
  }
  if (command == RETRO_ENVIRONMENT_SHUTDOWN) {
    shutdown = true;
    return true;
  }
  return false;
}

static void frame(const void *data, unsigned width, unsigned height,
                  size_t pitch) {
  check(data && width == 640 && height == 480 && pitch == 640 * sizeof(uint32_t),
        "invalid video frame shape");
  uint32_t pixel = *(const uint32_t *)data & UINT32_C(0xffffff);
  if (presented == 0) {
    first_pixel = pixel;
    if (OGM_LIBRETRO_TEST_API)
      check(first_pixel == UINT32_C(0x36d8aa), "fixture did not render tick zero");
  } else if (presented == 1) {
    if (OGM_LIBRETRO_TEST_API)
      check(pixel != first_pixel, "fixture must distinguish tick one");
  } else {
    check(pixel == first_pixel, "reset or reload did not restore the first frame");
  }
  presented++;
}

static void poll(void) { polls++; }

static int16_t input(unsigned port, unsigned device, unsigned index,
                     unsigned button) {
  check(port == 0 && device == RETRO_DEVICE_JOYPAD && index == 0,
        "unexpected controller input request");
  return button == RETRO_DEVICE_ID_JOYPAD_B ||
         button == RETRO_DEVICE_ID_JOYPAD_UP;
}

int main(int argc, char **argv) {
  check(argc == 2, "missing game fixture");
  check(retro_api_version() == RETRO_API_VERSION, "wrong ABI version");

  struct retro_system_info info;
  retro_get_system_info(&info);
  check(info.need_fullpath, "the core needs a game file path");
  check(retro_serialize_size() == 0 && !retro_serialize(NULL, 0),
        "the core must not claim unsupported save states");

  retro_set_environment(environment);
  retro_set_video_refresh(frame);
  retro_set_input_poll(poll);
  retro_set_input_state(input);
  retro_init();
  struct retro_game_info game = {.path = argv[1]};
  allow_pixel_format = false;
  check(!retro_load_game(&game), "accepted an unsupported pixel format");
  allow_pixel_format = true;
  check(!retro_load_game(NULL), "accepted missing content");
  check(retro_load_game(&game), "could not load the game");
  retro_run();
  retro_run();
  check(presented == 2 && polls == 2 && !shutdown, "initial game did not run");
  retro_reset();
  retro_run();
  check(presented == 3 && polls == 3 && !shutdown, "reset did not restart tick zero");
  retro_unload_game();
  retro_run();
  check(presented == 3 && polls == 3, "unloaded game still ran");
  check(retro_load_game(&game), "could not start a fresh game after unloading");
  retro_run();
  check(presented == 4 && polls == 4 && !shutdown, "fresh game did not run");
  retro_deinit();
  return 0;
}
