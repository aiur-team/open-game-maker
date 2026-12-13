#define _FILE_OFFSET_BITS 64
#define _POSIX_C_SOURCE 200809L

#include "mp3.h"

#define MINIMP3_IMPLEMENTATION
#define MINIMP3_NO_SIMD
#define MINIMP3_ONLY_MP3
#include <minimp3.h>

#include <stdbool.h>
#include <stdlib.h>
#include <string.h>

enum {
  READ_BUFFER_BYTES = 16 * 1024,
  DECODER_DELAY = 529,
  SEEK_MIN_FRAMES = 4,
  SYNTHESIS_HISTORY_FRAMES = 2,
};

struct ogm_mp3 {
  FILE *file;
  const uint8_t *memory;
  uint32_t length;
  uint8_t buffer[READ_BUFFER_BYTES];
  uint32_t buffer_start;
  size_t buffer_size;
  bool io_error;

  ogm_mp3_info_t info;
  uint32_t *offsets;
  size_t capacity;
  uint32_t frames;
  uint32_t trim_end;
  int free_frame_bytes;
  uint8_t header[HDR_SIZE];
  mp3dec_t decoder;
};

static const uint8_t *peek(ogm_mp3_t *mp3, uint32_t offset, size_t len) {
  if (len > mp3->length - offset)
    return NULL;
  if (mp3->memory)
    return mp3->memory + offset;
  if (offset >= mp3->buffer_start) {
    size_t start = offset - mp3->buffer_start;
    if (start <= mp3->buffer_size && len <= mp3->buffer_size - start) {
      return mp3->buffer + start;
    }
  }
  size_t remaining = mp3->length - offset;
  size_t count =
      remaining < sizeof(mp3->buffer) ? remaining : sizeof(mp3->buffer);
  if (fseeko(mp3->file, (off_t)offset, SEEK_SET) ||
      fread(mp3->buffer, 1, count, mp3->file) != count) {
    mp3->io_error = true;
    mp3->buffer_size = 0;
    return NULL;
  }
  mp3->buffer_start = offset;
  mp3->buffer_size = count;
  return mp3->buffer;
}

static uint32_t id3_bytes(ogm_mp3_t *mp3, uint32_t offset) {
  const uint8_t *tag = peek(mp3, offset, 10);
  if (!tag || memcmp(tag, "ID3", 3) ||
      ((tag[6] | tag[7] | tag[8] | tag[9]) & 0x80))
    return 0;
  uint32_t size = ((uint32_t)tag[6] << 21) | ((uint32_t)tag[7] << 14) |
                  ((uint32_t)tag[8] << 7) | tag[9];
  size += 10 + (tag[3] == 4 && (tag[5] & 0x10) ? 10 : 0);
  return size <= mp3->length - offset ? size : 0;
}

static bool at_trailer(ogm_mp3_t *mp3, uint32_t offset) {
  size_t size = mp3->length - offset;
  if (size < HDR_SIZE)
    return true;
  if (size > 8)
    size = 8;
  const uint8_t *tail = peek(mp3, offset, size);
  const uint8_t empty[8] = {0};
  return tail && (!memcmp(tail, "TAG", 3) ||
                  (size == 8 && !memcmp(tail, "APETAGEX", 8)) ||
                  !memcmp(tail, empty, size));
}

static unsigned main_data_offset(const uint8_t *header) {
  unsigned side = HDR_TEST_MPEG1(header) ? (HDR_IS_MONO(header) ? 17 : 32)
                                        : (HDR_IS_MONO(header) ? 9 : 17);
  return HDR_SIZE + (HDR_IS_CRC(header) ? 2 : 0) + side;
}

/* Xing/Info frames occupy a slot but carry metadata in place of audio. */
static bool read_gapless(ogm_mp3_t *mp3, const uint8_t *frame,
                         size_t frame_size) {
  size_t start = main_data_offset(frame);
  if (frame_size < start + 8)
    return false;
  const uint8_t *tag = frame + start;
  if (memcmp(tag, "Xing", 4) && memcmp(tag, "Info", 4))
    return false;
  unsigned flags = tag[7];
  size_t encoder = start + 8 + (flags & 1 ? 4 : 0) + (flags & 2 ? 4 : 0) +
                   (flags & 4 ? 100 : 0) + (flags & 8 ? 4 : 0);
  if (frame_size >= encoder + 24) {
    const uint8_t *lame = frame + encoder;
    if (!memcmp(lame, "LAME", 4) || !memcmp(lame, "Lavc", 4) ||
        !memcmp(lame, "Lavf", 4)) {
      unsigned delay = ((unsigned)lame[21] << 4) | (lame[22] >> 4);
      unsigned padding = ((unsigned)(lame[22] & 15) << 8) | lame[23];
      mp3->info.trim_start = delay + DECODER_DELAY;
      mp3->trim_end = padding > DECODER_DELAY ? padding - DECODER_DELAY : 0;
    }
  }
  return true;
}

static int record_frame(ogm_mp3_t *mp3, uint32_t offset) {
  if (mp3->frames == mp3->capacity) {
    if (mp3->capacity > SIZE_MAX / sizeof(*mp3->offsets) / 2)
      return OGM_EAUDIO_MEMORY;
    size_t capacity = mp3->capacity ? mp3->capacity * 2 : 64;
    uint32_t *offsets = realloc(mp3->offsets, capacity * sizeof(*offsets));
    if (!offsets)
      return OGM_EAUDIO_MEMORY;
    mp3->offsets = offsets;
    mp3->capacity = capacity;
  }
  mp3->offsets[mp3->frames] = offset;
  return OGM_EAUDIO_OK;
}

static int frame_bytes(const uint8_t *header, int free_frame_bytes) {
  return hdr_frame_bytes(header, free_frame_bytes) + hdr_padding(header);
}

/* The pinned decoder also supplies its own Layer III header helpers. Probe
 * for two matching frame headers at sync; only free format needs wider
 * lookahead. */
static int first_frame_bytes(ogm_mp3_t *mp3, uint32_t offset,
                             const uint8_t *header, int *free_bytes) {
  if (HDR_IS_FREE_FORMAT(header)) {
    size_t length = mp3->length - offset;
    if (length > READ_BUFFER_BYTES)
      length = READ_BUFFER_BYTES;
    const uint8_t *bytes = peek(mp3, offset, length);
    int size = 0;
    if (bytes && !mp3d_find_frame(bytes, (int)length, free_bytes, &size))
      return size;
    return 0;
  }
  int size = frame_bytes(header, 0);
  if (size > (int)HDR_SIZE && (uint32_t)size <= mp3->length - offset) {
    uint32_t next = offset + (uint32_t)size;
    const uint8_t *header_next = peek(mp3, next, HDR_SIZE);
    if ((header_next && hdr_compare(header, header_next)) ||
        at_trailer(mp3, next) || id3_bytes(mp3, next)) {
      return size;
    }
  }
  return 0;
}

static int scan(ogm_mp3_t *mp3, size_t limit, size_t *needed_samples) {
  bool over_budget = false;
  uint32_t min_payload = UINT32_MAX;
  for (uint32_t offset = 0; mp3->length - offset >= HDR_SIZE;) {
    const uint8_t *at = peek(mp3, offset, HDR_SIZE);
    if (!at)
      return OGM_EAUDIO_IO;
    uint8_t header[HDR_SIZE];
    memcpy(header, at, sizeof(header));
    if (!memcmp(header, "ID3", 3)) {
      uint32_t tag = id3_bytes(mp3, offset);
      if (tag) {
        offset += tag;
        continue;
      }
    }

    int bytes = 0;
    if (!mp3->info.hz) {
      int free_bytes = 0;
      if (hdr_valid(header) && HDR_GET_LAYER(header) == 1) {
        bytes = first_frame_bytes(mp3, offset, header, &free_bytes);
      }
      if (!bytes) {
        if (mp3->io_error)
          return OGM_EAUDIO_IO;
        offset++;
        continue;
      }
      mp3->info.hz = hdr_sample_rate_hz(header);
      mp3->info.frame_samples = hdr_frame_samples(header);
      mp3->free_frame_bytes = free_bytes;
      memcpy(mp3->header, header, sizeof(header));
      const uint8_t *frame = peek(mp3, offset, (size_t)bytes);
      if (!frame)
        return OGM_EAUDIO_IO;
      if (read_gapless(mp3, frame, (size_t)bytes)) {
        offset += (uint32_t)bytes;
        continue;
      }
    } else {
      if (!hdr_compare(mp3->header, header)) {
        if (at_trailer(mp3, offset))
          break;
        return mp3->io_error ? OGM_EAUDIO_IO : OGM_EAUDIO_FORMAT;
      }
      bytes = frame_bytes(header, mp3->free_frame_bytes);
      if ((uint32_t)bytes > mp3->length - offset)
        return OGM_EAUDIO_FORMAT;
    }

    uint64_t raw = ((uint64_t)mp3->frames + 1) * mp3->info.frame_samples;
    uint32_t trim = mp3->info.trim_start + mp3->trim_end;
    if (!over_budget && raw > trim && raw - trim > limit) {
      /* Continue counting without growing the index or allocating PCM. */
      over_budget = true;
      free(mp3->offsets);
      mp3->offsets = NULL;
    }
    if (!over_budget) {
      int result = record_frame(mp3, offset);
      if (result)
        return result;
      unsigned start = main_data_offset(header);
      uint32_t payload = (unsigned)bytes > start ? (unsigned)bytes - start : 0;
      if (payload < min_payload)
        min_payload = payload;
    }
    mp3->frames++;
    offset += (uint32_t)bytes;
  }

  uint64_t raw = (uint64_t)mp3->frames * mp3->info.frame_samples;
  uint32_t trim = mp3->info.trim_start + mp3->trim_end;
  if (raw <= trim)
    return OGM_EAUDIO_FORMAT;
  uint64_t total = raw - trim;
  if (needed_samples)
    *needed_samples = total > SIZE_MAX ? SIZE_MAX : (size_t)total;
  if (over_budget)
    return OGM_EAUDIO_BUDGET;
  if (total > UINT32_MAX)
    return OGM_EAUDIO_FORMAT;
  mp3->info.samples = (uint32_t)total;
  /* Warm up the bit reservoir before decoding the synthesis history. The
   * smallest payload covers VBR files without extra file reads on each seek. */
  unsigned reservoir = HDR_TEST_MPEG1(mp3->header) ? MAX_BITRESERVOIR_BYTES : 255;
  /* With no positive lower bound, decode from the beginning. */
  mp3->info.seek_preroll_frames = UINT32_MAX;
  if (min_payload) {
    unsigned frames = (reservoir + min_payload - 1) / min_payload +
                      SYNTHESIS_HISTORY_FRAMES;
    mp3->info.seek_preroll_frames =
        frames < SEEK_MIN_FRAMES ? SEEK_MIN_FRAMES : frames;
  }
  return OGM_EAUDIO_OK;
}

static int open_source(FILE *file, const uint8_t *buf, size_t n, size_t limit,
                       size_t *needed_samples, ogm_mp3_t **out) {
  *out = NULL;
  if (file) {
    if (fseeko(file, 0, SEEK_END))
      return OGM_EAUDIO_IO;
    off_t length = ftello(file);
    if (length < 0)
      return OGM_EAUDIO_IO;
    if ((uint64_t)length > UINT32_MAX)
      return OGM_EAUDIO_FORMAT;
    n = (size_t)length;
  }
  if (!n || n > UINT32_MAX)
    return OGM_EAUDIO_FORMAT;
  ogm_mp3_t *mp3 = calloc(1, sizeof(*mp3));
  if (!mp3)
    return OGM_EAUDIO_MEMORY;
  mp3->file = file;
  mp3->memory = buf;
  mp3->length = (uint32_t)n;
  int result = scan(mp3, limit, needed_samples);
  if (result) {
    ogm_mp3_close(mp3);
    return result;
  }
  *out = mp3;
  return OGM_EAUDIO_OK;
}

int ogm_mp3_open(FILE *file, ogm_mp3_t **out) {
  return open_source(file, NULL, 0, SIZE_MAX, NULL, out);
}

void ogm_mp3_close(ogm_mp3_t *mp3) {
  free(mp3->offsets);
  free(mp3);
}

const ogm_mp3_info_t *ogm_mp3_info(const ogm_mp3_t *mp3) { return &mp3->info; }

void ogm_mp3_reset(ogm_mp3_t *mp3) {
  memset(&mp3->decoder, 0, sizeof(mp3->decoder));
  mp3dec_init(&mp3->decoder);
  if (mp3->free_frame_bytes) {
    /* The index already determined the free-format frame size. */
    mp3->decoder.free_format_bytes = mp3->free_frame_bytes;
    memcpy(mp3->decoder.header, mp3->header, sizeof(mp3->header));
  }
}

int ogm_mp3_read_frame(ogm_mp3_t *mp3, uint32_t index,
                       int16_t out[OGM_MP3_MAX_FRAME_SAMPLES]) {
  if (index >= mp3->frames)
    return OGM_EAUDIO_FORMAT;
  uint32_t offset = mp3->offsets[index];
  const uint8_t *header = peek(mp3, offset, HDR_SIZE);
  if (!header)
    return OGM_EAUDIO_IO;
  if (!hdr_compare(mp3->header, header))
    return OGM_EAUDIO_FORMAT;
  int size = frame_bytes(header, mp3->free_frame_bytes);
  const uint8_t *bytes = peek(mp3, offset, (size_t)size);
  if (!bytes)
    return OGM_EAUDIO_IO;

  int16_t pcm[MINIMP3_MAX_SAMPLES_PER_FRAME];
  mp3dec_frame_info_t info = {0};
  int samples = mp3dec_decode_frame(&mp3->decoder, bytes, size, pcm, &info);
  if (info.frame_bytes != size || info.frame_offset || !mp3->decoder.header[0])
    return OGM_EAUDIO_FORMAT;
  if (!samples) {
    /* A cut MP3 or a seek can begin with an empty bit reservoir. */
    memset(out, 0, mp3->info.frame_samples * sizeof(*out));
  } else if (info.channels == 1) {
    memcpy(out, pcm, (size_t)samples * sizeof(*out));
  } else {
    for (int i = 0; i < samples; i++) {
      int sum = (int)pcm[2 * i] + pcm[2 * i + 1];
      out[i] = (int16_t)((sum < 0 ? sum - 1 : sum) / 2);
    }
  }
  return OGM_EAUDIO_OK;
}

static int decode_source(FILE *file, const uint8_t *buf, size_t n, size_t limit,
                         int16_t **out, uint32_t *samples, uint32_t *hz,
                         size_t *needed_samples) {
  *out = NULL;
  *samples = *hz = 0;
  if (needed_samples)
    *needed_samples = 0;
  ogm_mp3_t *mp3;
  int result = open_source(file, buf, n, limit, needed_samples, &mp3);
  if (result)
    return result;

  int16_t *pcm = malloc((size_t)mp3->info.samples * sizeof(*pcm));
  if (!pcm) {
    ogm_mp3_close(mp3);
    return OGM_EAUDIO_MEMORY;
  }

  ogm_mp3_reset(mp3);
  uint32_t skip = mp3->info.trim_start;
  uint32_t written = 0;
  for (uint32_t i = 0; written < mp3->info.samples; i++) {
    int16_t frame[OGM_MP3_MAX_FRAME_SAMPLES];
    result = ogm_mp3_read_frame(mp3, i, frame);
    if (result)
      break;
    uint32_t start =
        skip < mp3->info.frame_samples ? skip : mp3->info.frame_samples;
    skip -= start;
    uint32_t available = mp3->info.frame_samples - start;
    uint32_t remaining = mp3->info.samples - written;
    uint32_t take = available < remaining ? available : remaining;
    memcpy(pcm + written, frame + start, take * sizeof(*pcm));
    written += take;
  }

  if (result) {
    free(pcm);
  } else {
    *out = pcm;
    *samples = written;
    *hz = mp3->info.hz;
  }
  ogm_mp3_close(mp3);
  return result;
}

int ogm_mp3_decode_file(FILE *file, size_t max_samples, int16_t **out,
                        uint32_t *samples, uint32_t *hz,
                        size_t *needed_samples) {
  size_t limit = SIZE_MAX / sizeof(int16_t);
  if (max_samples < limit)
    limit = max_samples;
  return decode_source(file, NULL, 0, limit, out, samples, hz, needed_samples);
}

int ogm_mp3_decode_all(const uint8_t *buf, size_t n, int16_t **out,
                       uint32_t *samples, uint32_t *hz) {
  return decode_source(NULL, buf, n, SIZE_MAX / sizeof(int16_t), out, samples,
                       hz, NULL);
}
