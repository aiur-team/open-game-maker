#define _GNU_SOURCE
#include "present_internal.h"

#include <errno.h>
#include <linux/fb.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/mman.h>
#include <unistd.h>

#include "gfx.h"

#define CHECK(condition)                                                       \
  do {                                                                         \
    if (!(condition)) {                                                        \
      fprintf(stderr, "fbdev-test:%d: %s\n", __LINE__, #condition);            \
      exit(1);                                                                 \
    }                                                                          \
  } while (0)

static struct fb_var_screeninfo mode;
static struct fb_fix_screeninfo fix;
static unsigned int pans;
static bool reject_pan;

static int fake_ioctl(int fd, unsigned long request, void *arg) {
  (void)fd;
  switch (request) {
  case FBIOGET_VSCREENINFO:
    *(struct fb_var_screeninfo *)arg = mode;
    return 0;
  case FBIOGET_FSCREENINFO:
    *(struct fb_fix_screeninfo *)arg = fix;
    return 0;
  case FBIOPAN_DISPLAY:
    pans++;
    if (reject_pan) {
      errno = EINVAL;
      return -1;
    }
    mode.yoffset = ((struct fb_var_screeninfo *)arg)->yoffset;
    return 0;
  default:
    errno = ENOTTY;
    return -1;
  }
}

static void test_frame(int w, int h, const char *rotation, int rotate180,
                       int initial_row, unsigned int extra_rows, bool no_pan) {
  pans = 0;
  reject_pan = no_pan;
  if (rotation)
    CHECK(setenv("OGM_ROTATE", rotation, 1) == 0);
  else
    CHECK(unsetenv("OGM_ROTATE") == 0);

  size_t stride = (size_t)w + 4;
  mode = (struct fb_var_screeninfo){
      .xres = w,
      .yres = h,
      .xres_virtual = stride,
      .yres_virtual = (unsigned int)h + extra_rows,
      .xoffset = 2,
      .yoffset = initial_row,
      .bits_per_pixel = 32,
      .red = {.offset = 16, .length = 8},
      .green = {.offset = 8, .length = 8},
      .blue = {.offset = 0, .length = 8},
      .transp = {.offset = 24, .length = 8},
  };
  size_t bytes = stride * mode.yres_virtual * sizeof(uint32_t);
  fix = (struct fb_fix_screeninfo){
      .smem_len = bytes,
      .type = FB_TYPE_PACKED_PIXELS,
      .visual = FB_VISUAL_TRUECOLOR,
      .line_length = stride * sizeof(uint32_t),
  };
  int fd = memfd_create("fake-fb", MFD_CLOEXEC);
  CHECK(fd >= 0);
  CHECK(ftruncate(fd, (off_t)bytes) == 0);
  uint32_t *map = mmap(NULL, bytes, PROT_READ, MAP_SHARED, fd, 0);
  CHECK(map != MAP_FAILED);

  ogm_present *present = present_fbdev_open_for_test(fd, fake_ioctl);
  CHECK(present);
  int width, height, rotate;
  present_info(present, &width, &height, &rotate);
  CHECK(width == w && height == h && rotate == rotate180);

  uint32_t *logical = calloc(320 * 240, sizeof(*logical));
  uint16_t *device = calloc((size_t)w * h, sizeof(*device));
  CHECK(logical && device);
  logical[0] = 0xff0000;
  const ogm_fb_t source = {320, 240, logical};
  ogm_present_rgb565(&source, device, w, h, w, 2, rotate);
  CHECK(present_frame(present, device) == 0);

  bool double_buffered = extra_rows >= (unsigned int)h;
  int displayed_row =
      double_buffered && !no_pan ? (initial_row ? 0 : h) : initial_row;
  CHECK(mode.yoffset == (unsigned int)displayed_row);
  CHECK(pans == (unsigned int)double_buffered);
  int left = (w - 640) / 2;
  int top = (h - 480) / 2;
  int x = rotate ? w - left - 2 : left;
  int y = rotate ? h - top - 2 : top;
  const uint32_t *page = map + (size_t)displayed_row * stride;
  CHECK(page[0] == 0);
  const uint32_t *red = page + (size_t)y * stride + x + mode.xoffset;
  CHECK(red[0] == 0xffff0000 && red[1] == 0xffff0000);
  CHECK(red[stride] == 0xffff0000 && red[stride + 1] == 0xffff0000);
  if (left > 0)
    CHECK(page[(size_t)top * stride + mode.xoffset + left - 1] == 0xff000000);
  if (top > 0)
    CHECK(page[(size_t)(top - 1) * stride + mode.xoffset + left] == 0xff000000);

  logical[0] = 0x00ff00;
  ogm_present_rgb565(&source, device, w, h, w, 2, rotate);
  CHECK(present_frame(present, device) == 0);
  CHECK(mode.yoffset == (unsigned int)initial_row);
  unsigned int expected_pans = double_buffered ? (no_pan ? 1 : 2) : 0;
  CHECK(pans == expected_pans);
  CHECK(map[((size_t)initial_row + y) * stride + x + mode.xoffset] ==
        0xff00ff00);

  present_close(present);
  CHECK(munmap(map, bytes) == 0);
  free(device);
  free(logical);
}

int main(void) {
  test_frame(640, 480, NULL, 1, 0, 480, false);
  test_frame(640, 480, "0", 0, 480, 480, false);
  test_frame(752, 560, "0", 0, 0, 560, true);
  test_frame(752, 560, "180", 1, 1, 1, false);
  return 0;
}
