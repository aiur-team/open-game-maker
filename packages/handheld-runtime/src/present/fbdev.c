#define _POSIX_C_SOURCE 200809L
#include "present_internal.h"

#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <linux/fb.h>
#include <stdbool.h>
#include <stdlib.h>
#include <sys/ioctl.h>
#include <sys/mman.h>
#include <unistd.h>

typedef struct {
  ogm_present present;
  int fd;
  int (*control)(int, unsigned long, void *);
  struct fb_var_screeninfo mode;
  uint32_t *pixels;
  size_t mapped_size;
  size_t stride;
  bool flip;
  uint32_t colors[65536];
} fbdev_present;

static int fb_ioctl(int fd, unsigned long request, void *arg) {
  return ioctl(fd, request, arg);
}

static bool color_channel(struct fb_bitfield field) {
  return field.length == 8 && field.offset <= 24 && field.msb_right == 0;
}

static bool color_table(fbdev_present *fb) {
  const struct fb_var_screeninfo *mode = &fb->mode;
  if (!color_channel(mode->red) || !color_channel(mode->green) ||
      !color_channel(mode->blue) ||
      (mode->transp.length && !color_channel(mode->transp)))
    return false;

  uint32_t rmask = UINT32_C(0xff) << mode->red.offset;
  uint32_t gmask = UINT32_C(0xff) << mode->green.offset;
  uint32_t bmask = UINT32_C(0xff) << mode->blue.offset;
  uint32_t alpha = ~(rmask | gmask | bmask);
  if ((rmask & gmask) || (rmask & bmask) || (gmask & bmask) ||
      (mode->transp.length && alpha != (UINT32_C(0xff) << mode->transp.offset)))
    return false;

  for (uint32_t i = 0; i < 65536; i++) {
    uint32_t r = (i >> 11) & 31;
    uint32_t g = (i >> 5) & 63;
    uint32_t b = i & 31;
    r = (r << 3) | (r >> 2);
    g = (g << 2) | (g >> 4);
    b = (b << 3) | (b >> 2);
    fb->colors[i] = alpha | (r << mode->red.offset) |
                    (g << mode->green.offset) | (b << mode->blue.offset);
  }
  return true;
}

static void fbdev_copy(fbdev_present *fb, uint32_t row, const uint16_t *src) {
  for (int y = 0; y < fb->present.h; y++) {
    uint32_t *dst =
        fb->pixels + ((size_t)row + y) * fb->stride + fb->mode.xoffset;
    for (int x = 0; x < fb->present.w; x++)
      dst[x] = fb->colors[*src++];
  }
}

static int fbdev_frame(ogm_present *present, const uint16_t *src) {
  fbdev_present *fb = (fbdev_present *)present;
  if (fb->flip) {
    struct fb_var_screeninfo next = fb->mode;
    uint32_t back = fb->mode.yoffset ? 0 : fb->mode.yres;
    next.yoffset = back;
    next.activate = FB_ACTIVATE_NOW;
    fbdev_copy(fb, back, src);
    if (fb->control(fb->fd, FBIOPAN_DISPLAY, &next) == 0) {
      fb->mode.yoffset = back;
      return 0;
    }
    /* Some drivers advertise a virtual page but refuse to pan. */
    fb->flip = false;
  }
  fbdev_copy(fb, fb->mode.yoffset, src);
  return 0;
}

static void fbdev_close(ogm_present *present) {
  fbdev_present *fb = (fbdev_present *)present;
  if (fb->pixels != MAP_FAILED)
    munmap(fb->pixels, fb->mapped_size);
  close(fb->fd);
}

static ogm_present *fbdev_open(int fd,
                               int (*control)(int, unsigned long, void *)) {
  fbdev_present *fb = calloc(1, sizeof(*fb));
  if (!fb) {
    int saved = errno;
    close(fd);
    errno = saved;
    return NULL;
  }
  fb->fd = fd;
  fb->control = control;
  fb->pixels = MAP_FAILED;
  fb->present.close = fbdev_close;

  struct fb_var_screeninfo *mode = &fb->mode;
  struct fb_fix_screeninfo fix;
  if (control(fd, FBIOGET_VSCREENINFO, mode) == -1 ||
      control(fd, FBIOGET_FSCREENINFO, &fix) == -1)
    goto fail;
  if (fix.type != FB_TYPE_PACKED_PIXELS || fix.visual != FB_VISUAL_TRUECOLOR ||
      fix.line_length == 0 || fix.line_length % sizeof(uint32_t) ||
      mode->bits_per_pixel != 32 || mode->nonstd || mode->grayscale ||
      mode->xres == 0 || mode->xres > INT_MAX || mode->yres == 0 ||
      mode->yres > INT_MAX || !color_table(fb)) {
    errno = ENOTSUP;
    goto fail;
  }

  fb->stride = fix.line_length / sizeof(uint32_t);
  uint32_t rows = fix.smem_len / fix.line_length;
  if (rows > mode->yres_virtual)
    rows = mode->yres_virtual;
  if (mode->xoffset > fb->stride || mode->xres > fb->stride - mode->xoffset ||
      mode->yoffset > rows || mode->yres > rows - mode->yoffset) {
    errno = EINVAL;
    goto fail;
  }

  fb->mapped_size = (size_t)rows * fix.line_length;
  fb->pixels =
      mmap(NULL, fb->mapped_size, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
  if (fb->pixels == MAP_FAILED)
    goto fail;
  fb->flip = rows / mode->yres >= 2 &&
             (mode->yoffset == 0 || mode->yoffset == mode->yres);
  fb->present.w = (int)mode->xres;
  fb->present.h = (int)mode->yres;
  fb->present.rotate180 = present_rotation(1);
  fb->present.frame = fbdev_frame;
  return &fb->present;

fail: {
  int saved = errno;
  present_close(&fb->present);
  errno = saved;
  return NULL;
}
}

ogm_present *present_fbdev_open(void) {
  int fd = open("/dev/fb0", O_RDWR | O_CLOEXEC);
  return fd >= 0 ? fbdev_open(fd, fb_ioctl) : NULL;
}

#ifdef OGM_TEST_FB
ogm_present *present_fbdev_open_for_test(int fd,
                                         int (*control)(int, unsigned long,
                                                        void *)) {
  return fbdev_open(fd, control);
}
#endif
