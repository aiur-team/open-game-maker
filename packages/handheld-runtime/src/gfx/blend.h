#ifndef OGM_GFX_BLEND_H
#define OGM_GFX_BLEND_H

#include <stdint.h>

#define OGM_RGB_MASK UINT32_C(0x00ffffff)
#define OGM_CHANNEL_PAIR UINT32_C(0x00ff00ff)

/* Multiply two 8-bit channels in separate 16-bit lanes and round each /255. */
static inline uint32_t scale_pair(uint32_t pair, uint8_t alpha) {
  uint32_t product = (pair & OGM_CHANNEL_PAIR) * alpha + UINT32_C(0x00800080);
  product += (product >> 8) & OGM_CHANNEL_PAIR;
  return (product >> 8) & OGM_CHANNEL_PAIR;
}

static inline uint32_t modulate(uint32_t argb, uint8_t alpha) {
  return scale_pair(argb, alpha) | (scale_pair(argb >> 8, alpha) << 8);
}

static inline uint32_t source_over(uint32_t dst, uint32_t src) {
  uint8_t alpha = src >> 24;
  if (alpha == 255)
    return src;
  if (alpha == 0)
    return dst;
  return src + modulate(dst, 255 - alpha);
}

#endif
