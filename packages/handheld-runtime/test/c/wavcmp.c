#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static uint16_t u16(const uint8_t *p) {
  return (uint16_t)(p[0] | (uint16_t)p[1] << 8);
}

static uint32_t u32(const uint8_t *p) {
  return u16(p) | (uint32_t)u16(p + 2) << 16;
}

static int sample(const uint8_t *bytes) {
  int value = u16(bytes);
  return value > INT16_MAX ? value - 65536 : value;
}

static int read_header(FILE *file, uint8_t header[44]) {
  return fread(header, 1, 44, file) == 44 && !memcmp(header, "RIFF", 4) &&
         !memcmp(header + 8, "WAVEfmt ", 8) && u32(header + 16) == 16 &&
         u16(header + 20) == 1 && u16(header + 22) == 2 &&
         u16(header + 32) == 4 && u16(header + 34) == 16 &&
         !memcmp(header + 36, "data", 4) && u32(header + 4) >= 36 &&
         u32(header + 4) - 36 == u32(header + 40) && u32(header + 40) % 4 == 0;
}

static int compare(FILE *actual, FILE *expected, unsigned long tolerance) {
  uint8_t a[44], b[44];
  if (!read_header(actual, a) || !read_header(expected, b) ||
      memcmp(a, b, sizeof(a))) {
    fputs("wavcmp: mismatched or invalid stereo PCM WAV headers\n", stderr);
    return 1;
  }

  uint32_t size = u32(a + 40);
  unsigned max_diff = 0;
  for (uint32_t i = 0; i < size; i += 2) {
    if (fread(a, 1, 2, actual) != 2 || fread(b, 1, 2, expected) != 2) {
      fputs("wavcmp: truncated PCM data\n", stderr);
      return 1;
    }
    unsigned diff = (unsigned)abs(sample(a) - sample(b));
    if (diff > max_diff)
      max_diff = diff;
  }
  if (fgetc(actual) != EOF || fgetc(expected) != EOF || ferror(actual) ||
      ferror(expected)) {
    fputs("wavcmp: unexpected data after PCM\n", stderr);
    return 1;
  }
  printf("wavcmp: %u frames, maximum difference %u LSB (limit %lu)\n", size / 4,
         max_diff, tolerance);
  return max_diff > tolerance;
}

int main(int argc, char **argv) {
  char *end;
  if (argc != 4) {
    fputs("usage: wavcmp actual.wav expected.wav tolerance\n", stderr);
    return 1;
  }
  unsigned long tolerance = strtoul(argv[3], &end, 10);
  if (end == argv[3] || *end || tolerance > UINT16_MAX)
    return 1;

  FILE *actual = fopen(argv[1], "rb");
  FILE *expected = fopen(argv[2], "rb");
  int failed = 1;
  if (actual && expected)
    failed = compare(actual, expected, tolerance);
  else
    fputs("wavcmp: could not open both WAV files\n", stderr);
  if (actual)
    fclose(actual);
  if (expected)
    fclose(expected);
  return failed;
}
