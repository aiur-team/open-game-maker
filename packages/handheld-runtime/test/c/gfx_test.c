#include <inttypes.h>
#include <stdio.h>
#include <string.h>

#include "gfx.h"

static int failures;

static void expect_pixel(const char *label, uint32_t actual,
                         uint32_t expected) {
  if (actual == expected)
    return;
  fprintf(stderr, "%s: got 0x%08" PRIx32 ", expected 0x%08" PRIx32 "\n", label,
          actual, expected);
  failures++;
}

static void test_fill(void) {
  uint32_t pixels[9] = {0};
  ogm_fb_t fb = {3, 3, pixels};
  ogm_gfx_fill(&fb, -1, -1, 3, 3, 0xffff0000);
  expect_pixel("clipped opaque fill", pixels[0], 0x00ff0000);
  expect_pixel("last clipped fill pixel", pixels[4], 0x00ff0000);
  expect_pixel("outside clipped fill", pixels[5], 0);
  ogm_gfx_fill(&fb, 0, 0, 1, 1, ogm_gfx_premultiply(0x8000ffff));
  expect_pixel("50% cyan over red", pixels[0], 0x007f8080);
  ogm_gfx_fill(&fb, 2, 0, 1, 1, ogm_gfx_premultiply(0x80ffffff));
  expect_pixel("50% white over black", pixels[2], 0x00808080);
  ogm_gfx_clear(&fb, 2, 2, -1, -1);
  expect_pixel("negative clear dimensions", pixels[4], 0);
  expect_pixel("pixel outside clear", pixels[3], 0x00ff0000);
  ogm_gfx_fill(&fb, INT64_MAX, INT64_MIN, INT64_MAX, -1, 0xffffffff);
  expect_pixel("offscreen extreme fill", pixels[8], 0);
}

static void test_blit(void) {
  uint32_t source[] = {0xffff0000, 0xff0000ff, 0, 0x80008000};
  ogm_image_t image = {{2, 2, source}, false};
  uint32_t dest[12];
  ogm_fb_t fb = {4, 3, dest};

  ogm_gfx_fill(&fb, 0, 0, 4, 3, 0xff123456);
  ogm_gfx_blit(&fb, &image, 0, 0, 2, 2, 0, 0, 1, 1, 255);
  expect_pixel("opaque red sprite", dest[0], 0x00ff0000);
  expect_pixel("transparent sprite pixel", dest[4], 0x00123456);
  expect_pixel("translucent sprite pixel", dest[5], 0x00099a2b);
  ogm_gfx_blit(&fb, &image, 0, 0, 1, 1, 1, 1, 1, 1, 0);
  expect_pixel("zero global alpha", dest[5], 0x00099a2b);
  ogm_gfx_blit(&fb, &image, 0, 0, 1, 1, 3, 2, 1, 1, 128);
  expect_pixel("half global alpha", dest[11], 0x00891a2b);

  ogm_gfx_clear(&fb, 0, 0, 4, 3);
  ogm_gfx_blit(&fb, &image, 0, 0, 2, 2, -1, -1, 1, 1, 255);
  expect_pixel("source phase after destination clipping", dest[0], 0x00008000);
  expect_pixel("outside clipped destination", dest[1], 0);
  ogm_gfx_blit(&fb, &image, -1, 0, 3, 1, 0, 2, 2, 1, 255);
  expect_pixel("clipped source preserves its offset", dest[8], 0);
  expect_pixel("clipped source scaled first pixel", dest[10], 0x00ff0000);
  expect_pixel("clipped source scaled second pixel", dest[11], 0x00ff0000);

  ogm_gfx_clear(&fb, 0, 0, 4, 3);
  ogm_gfx_blit(&fb, &image, 0, 0, 2, 1, 4, 2, -2, -1, 255);
  expect_pixel("mirrored blue pixel", dest[4], 0x000000ff);
  expect_pixel("mirrored blue repeat", dest[5], 0x000000ff);
  expect_pixel("mirrored red pixel", dest[6], 0x00ff0000);
  expect_pixel("mirrored red repeat", dest[7], 0x00ff0000);
  ogm_gfx_blit_mask(&fb, &image, 0, 1, 2, 1, 0, 0, 1, 1, 0xff00ffff);
  expect_pixel("transparent glyph texel", dest[0], 0);
  expect_pixel("glyph uses alpha and tint", dest[1], 0x00008080);

  ogm_gfx_clear(&fb, 0, 0, 4, 3);
  ogm_gfx_blit(&fb, &image, 0, 0, 2, 1, INT64_MIN, 0, INT64_MAX, 1, 255);
  expect_pixel("large-scale clipped source phase", dest[0], 0x000000ff);
  ogm_gfx_blit(&fb, &image, 0, 0, 2, 1, INT64_MAX, 1, INT64_MIN, 1, 255);
  expect_pixel("large-scale reversed source phase", dest[4], 0x00ff0000);

  image.fb.h = 1;
  image.opaque = true;
  ogm_gfx_blit(&fb, &image, 0, 0, 2, 1, 0, 2, 1, 1, 255);
  expect_pixel("opaque row red", dest[8], 0x00ff0000);
  expect_pixel("opaque row blue", dest[9], 0x000000ff);
}

static void test_present(void) {
  uint32_t pixels[] = {0x00ff0000, 0xab00ff00, 0x000000ff, 0x00123456};
  ogm_fb_t src = {2, 2, pixels};
  uint16_t dst[6][9];
  memset(dst, 0xff, sizeof(dst));
  ogm_present_rgb565(&src, &dst[0][0], 8, 6, 9, 2, 0);
  expect_pixel("letterbox top", dst[0][2], 0);
  expect_pixel("letterbox left", dst[1][1], 0);
  expect_pixel("letterbox right", dst[1][6], 0);
  expect_pixel("letterbox bottom", dst[5][5], 0);
  expect_pixel("present red origin", dst[1][2], 0xf800);
  expect_pixel("present red repeat", dst[2][3], 0xf800);
  expect_pixel("present green", dst[1][4], 0x07e0);
  expect_pixel("present blue", dst[3][2], 0x001f);
  expect_pixel("present truncated color", dst[4][5], 0x11aa);
  expect_pixel("preserve pitch padding", dst[0][8], 0xffff);

  ogm_present_rgb565(&src, &dst[0][0], 8, 6, 9, 2, 1);
  expect_pixel("rotated origin", dst[4][5], 0xf800);
  expect_pixel("rotated repeat", dst[3][4], 0xf800);
  expect_pixel("rotated blue", dst[1][5], 0x001f);

  uint32_t overlay_pixels[4] = {0};
  ogm_fb_t overlay = {2, 2, overlay_pixels};
  uint32_t icon_pixels[] = {0x80008000, 0xff00ff00};
  ogm_image_t icon = {{2, 1, icon_pixels}, false};
  ogm_gfx_layer_fill(&overlay, 0, 0, 1, 1, 0x80000080);
  ogm_gfx_layer_blit(&overlay, &icon, 1, 0, 1, 1, 1, 1, 1, 1, 255);
  ogm_gfx_layer_blit_mask(&overlay, &icon, 0, 0, 1, 1, 0, 1, 1, 1, 0xffff00ff);
  expect_pixel("overlay fill preserves alpha", overlay_pixels[0], 0x80000080);
  expect_pixel("overlay mask preserves alpha", overlay_pixels[2], 0x80800080);
  ogm_present_rgb565_overlay(&src, &overlay, &dst[0][0], 4, 4, 9, 2, 0);
  expect_pixel("translucent overlay over game", dst[0][0], 0x7810);
  expect_pixel("transparent overlay shows game", dst[0][2], 0x07e0);
  expect_pixel("translucent overlay mask over game", dst[2][0], 0x801f);
  expect_pixel("opaque overlay replaces game", dst[2][2], 0x07e0);
  expect_pixel("compositor leaves game unchanged", pixels[0], 0x00ff0000);

  ogm_present_rgb565(&src, &dst[0][0], 5, 5, 9, 2, 1);
  expect_pixel("odd letterbox rotates top", dst[0][4], 0);
  expect_pixel("odd letterbox rotates left", dst[4][0], 0);
  expect_pixel("odd letterbox rotates game pixel", dst[4][4], 0xf800);
}

int main(void) {
  test_fill();
  test_blit();
  test_present();
  return failures != 0;
}
