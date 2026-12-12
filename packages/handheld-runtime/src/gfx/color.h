#ifndef OGM_GFX_COLOR_H
#define OGM_GFX_COLOR_H

#include <stdbool.h>
#include <stdint.h>

enum { OGM_COLOR_TEXT_CAPACITY = 32 };

bool ogm_parse_color(const char *value, uint32_t *argb);
void ogm_format_color(uint32_t argb, char output[OGM_COLOR_TEXT_CAPACITY]);

#endif
