#include "color.h"

#include <stdio.h>
#include <string.h>

static bool digit(char c) { return c >= '0' && c <= '9'; }

static int hex_digit(char c) {
  if (digit(c))
    return c - '0';
  c |= 0x20;
  return c >= 'a' && c <= 'f' ? c - 'a' + 10 : -1;
}

static bool parse_hex(const char *text, uint32_t *argb) {
  size_t digits = strlen(text);
  if (digits != 3 && digits != 6 && digits != 8)
    return false;
  uint32_t value = 0;
  for (; *text; text++) {
    int digit_value = hex_digit(*text);
    if (digit_value < 0)
      return false;
    value = digits == 3 ? (value << 8) | (uint32_t)(digit_value * 17)
                        : (value << 4) | (uint32_t)digit_value;
  }
  *argb = digits == 8 ? (value >> 8) | (value << 24) : value | 0xff000000u;
  return true;
}

// The shim uses JavaScript's \s for spaces inside rgb()/rgba().
static const char *skip_space(const char *text, bool *css_space) {
  static const char *const spaces[] = {
      "\xc2\xa0",     "\xe1\x9a\x80", "\xe2\x80\x80", "\xe2\x80\x81",
      "\xe2\x80\x82", "\xe2\x80\x83", "\xe2\x80\x84", "\xe2\x80\x85",
      "\xe2\x80\x86", "\xe2\x80\x87", "\xe2\x80\x88", "\xe2\x80\x89",
      "\xe2\x80\x8a", "\xe2\x80\xa8", "\xe2\x80\xa9", "\xe2\x80\xaf",
      "\xe2\x81\x9f", "\xe3\x80\x80", "\xef\xbb\xbf"};
  while (*text) {
    if (*text == ' ' || (*text >= '\t' && *text <= '\r')) {
      if (*text == '\v')
        *css_space = false;
      text++;
      continue;
    }
    size_t i = 0;
    for (; i < sizeof(spaces) / sizeof(*spaces); i++) {
      size_t len = strlen(spaces[i]);
      if (strncmp(text, spaces[i], len) == 0) {
        *css_space = false;
        text += len;
        break;
      }
    }
    if (i == sizeof(spaces) / sizeof(*spaces))
      break;
  }
  return text;
}

static unsigned parse_channel(const char **text) {
  unsigned value = 0;
  while (digit(**text)) {
    if (value < 255)
      value = value * 10 + (unsigned)(**text - '0');
    (*text)++;
  }
  return value > 255 ? 255 : value;
}

static bool parse_alpha(const char **text, unsigned *alpha) {
  bool has_integer = digit(**text);
  double value = parse_channel(text);
  if (**text == '.') {
    (*text)++;
    if (!digit(**text))
      return false;
    double place = 0.1;
    while (digit(**text)) {
      value += (double)(**text - '0') * place;
      place *= 0.1;
      (*text)++;
    }
  } else if (!has_integer) {
    return false;
  }
  *alpha = value >= 1 ? 255 : (unsigned)(255 * value + 0.5);
  return true;
}

bool ogm_parse_color(const char *text, uint32_t *argb) {
  if (*text == '#')
    return parse_hex(text + 1, argb);
  if (strlen(text) < 4 || (text[0] | 0x20) != 'r' ||
      (text[1] | 0x20) != 'g' || (text[2] | 0x20) != 'b')
    return false;
  text += 3;
  bool with_alpha = (*text | 0x20) == 'a';
  if (with_alpha)
    text++;
  if (*text++ != '(')
    return false;

  uint32_t color = 0;
  bool css_space = true;
  for (int i = 0; i < 3; i++) {
    text = skip_space(text, &css_space);
    if (!digit(*text))
      return false;
    color = (color << 8) | parse_channel(&text);
    text = skip_space(text, &css_space);
    if (i < 2 && *text++ != ',')
      return false;
  }
  unsigned alpha = 255;
  if (with_alpha) {
    if (*text++ != ',')
      return false;
    text = skip_space(text, &css_space);
    if (!parse_alpha(&text, &alpha))
      return false;
    text = skip_space(text, &css_space);
  }
  if (text[0] != ')' || text[1] != '\0')
    return false;
  // CSS ignores colors with whitespace accepted only by the JS guard.
  if (css_space)
    *argb = color | (alpha << 24);
  return true;
}

void ogm_format_color(uint32_t argb, char output[OGM_COLOR_TEXT_CAPACITY]) {
  unsigned alpha = argb >> 24;
  if (alpha == 255) {
    snprintf(output, OGM_COLOR_TEXT_CAPACITY, "#%06x", argb & 0xffffffu);
    return;
  }
  char fraction[12] = "0";
  if (alpha) {
    unsigned hundredths = (alpha * 100 + 127) / 255;
    if ((hundredths * 255 + 50) / 100 == alpha) {
      if (hundredths % 10 == 0)
        snprintf(fraction, sizeof(fraction), "0.%u", hundredths / 10);
      else
        snprintf(fraction, sizeof(fraction), "0.%02u", hundredths);
    } else {
      snprintf(fraction, sizeof(fraction), "0.%03u", (alpha * 1000 + 127) / 255);
    }
  }
  snprintf(output, OGM_COLOR_TEXT_CAPACITY, "rgba(%u, %u, %u, %.5s)",
           (argb >> 16) & 255, (argb >> 8) & 255, argb & 255, fraction);
}
