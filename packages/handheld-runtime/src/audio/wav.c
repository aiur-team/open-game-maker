#include "wav.h"

static void le16(uint8_t *bytes, uint16_t value) {
  bytes[0] = (uint8_t)value;
  bytes[1] = (uint8_t)(value >> 8);
}

static void le32(uint8_t *bytes, uint32_t value) {
  le16(bytes, (uint16_t)value);
  le16(bytes + 2, (uint16_t)(value >> 16));
}

bool ogm_wav_open(ogm_wav_t *wav, const char *path, uint32_t hz) {
  uint8_t header[44] = {
      'R', 'I', 'F', 'F', 36, 0, 0,   0,   'W', 'A', 'V', 'E', 'f', 'm', 't',
      ' ', 16,  0,   0,   0,  1, 0,   2,   0,   0,   0,   0,   0,   0,   0,
      0,   0,   4,   0,   16, 0, 'd', 'a', 't', 'a', 0,   0,   0,   0,
  };
  le32(header + 24, hz);
  le32(header + 28, hz * 4);
  wav->file = fopen(path, "wb");
  if (!wav->file)
    return false;
  if (fwrite(header, 1, sizeof(header), wav->file) != sizeof(header)) {
    fclose(wav->file);
    wav->file = NULL;
    return false;
  }
  return true;
}

void ogm_wav_write(void *user, const int16_t *pcm, int frames) {
  ogm_wav_t *wav = user;
  if (wav->failed || frames <= 0)
    return;
  if ((uint32_t)frames > (UINT32_MAX - 36 - wav->bytes) / 4) {
    wav->failed = true;
    return;
  }
  // Serialize explicitly so the dump format is independent of host endianness.
  enum { BLOCK_FRAMES = 512 };
  uint8_t block[BLOCK_FRAMES * 4];
  while (frames) {
    int chunk = frames < BLOCK_FRAMES ? frames : BLOCK_FRAMES;
    for (int i = 0; i < chunk * 2; i++)
      le16(block + i * 2, (uint16_t)pcm[i]);
    uint32_t count = (uint32_t)chunk * 4;
    if (fwrite(block, 1, count, wav->file) != count) {
      wav->failed = true;
      return;
    }
    wav->bytes += count;
    pcm += chunk * 2;
    frames -= chunk;
  }
}

static bool write_size(FILE *file, long offset, uint32_t size) {
  uint8_t bytes[4];
  le32(bytes, size);
  return fseek(file, offset, SEEK_SET) == 0 &&
         fwrite(bytes, 1, sizeof(bytes), file) == sizeof(bytes);
}

bool ogm_wav_close(ogm_wav_t *wav) {
  bool ok = !wav->failed && write_size(wav->file, 4, 36 + wav->bytes) &&
            write_size(wav->file, 40, wav->bytes);
  if (fclose(wav->file) != 0)
    ok = false;
  wav->file = NULL;
  return ok;
}
