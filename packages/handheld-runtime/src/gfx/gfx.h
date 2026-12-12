#ifndef OGM_GFX_H
#define OGM_GFX_H

#include "fb.h"

/* Pixels in images and host layers are premultiplied 0xAARRGGBB. */
typedef struct {
  ogm_fb_t fb;
  bool opaque;
} ogm_image_t;

uint32_t ogm_gfx_premultiply(uint32_t argb);
uint32_t ogm_gfx_modulate(uint32_t premul, uint8_t alpha);

void ogm_gfx_fill(ogm_fb_t *fb, int64_t x, int64_t y, int64_t w, int64_t h,
                  uint32_t premul);
void ogm_gfx_clear(ogm_fb_t *fb, int64_t x, int64_t y, int64_t w, int64_t h);

/* Source extents are nonnegative. Signed scales extend the destination from
 * its origin in either direction. A zero scale draws nothing. */
void ogm_gfx_blit(ogm_fb_t *fb, const ogm_image_t *img, int64_t sx, int64_t sy,
                  int64_t sw, int64_t sh, int64_t dx, int64_t dy,
                  int64_t scale_x, int64_t scale_y, uint8_t alpha);
void ogm_gfx_blit_mask(ogm_fb_t *fb, const ogm_image_t *img, int64_t sx,
                       int64_t sy, int64_t sw, int64_t sh, int64_t dx,
                       int64_t dy, int64_t scale_x, int64_t scale_y,
                       uint32_t tint);

/* A host layer starts transparent when allocated with ogm_fb_init and can be
 * cleared with ogm_gfx_clear. Its drawing operations preserve pixel alpha. */
void ogm_gfx_layer_fill(ogm_fb_t *layer, int64_t x, int64_t y, int64_t w,
                        int64_t h, uint32_t premul);
void ogm_gfx_layer_blit(ogm_fb_t *layer, const ogm_image_t *img, int64_t sx,
                        int64_t sy, int64_t sw, int64_t sh, int64_t dx,
                        int64_t dy, int64_t scale_x, int64_t scale_y,
                        uint8_t alpha);
void ogm_gfx_layer_blit_mask(ogm_fb_t *layer, const ogm_image_t *img,
                             int64_t sx, int64_t sy, int64_t sw, int64_t sh,
                             int64_t dx, int64_t dy, int64_t scale_x,
                             int64_t scale_y, uint32_t tint);

/* The destination stride is in pixels. An optional, source-sized host layer
 * is composited over the game without changing either buffer. */
void ogm_present_rgb565(const ogm_fb_t *src, uint16_t *dst, int dst_w,
                        int dst_h, int dst_stride_px, int scale, int rotate180);
void ogm_present_rgb565_overlay(const ogm_fb_t *src, const ogm_fb_t *overlay,
                                uint16_t *dst, int dst_w, int dst_h,
                                int dst_stride_px, int scale, int rotate180);

#endif
