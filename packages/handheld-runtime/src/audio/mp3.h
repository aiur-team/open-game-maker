#ifndef OGM_AUDIO_MP3_H
#define OGM_AUDIO_MP3_H

#include <stddef.h>
#include <stdint.h>
#include <stdio.h>

enum {
  OGM_EAUDIO_OK,
  OGM_EAUDIO_IO,
  OGM_EAUDIO_FORMAT,
  OGM_EAUDIO_MEMORY,
  OGM_EAUDIO_BUDGET,
  OGM_EAUDIO_OPTION,
};

enum { OGM_MP3_MAX_FRAME_SAMPLES = 1152 };

typedef struct ogm_mp3 ogm_mp3_t;

typedef struct {
  uint32_t hz;
  uint32_t samples;
  uint32_t frame_samples;
  uint32_t trim_start;
  uint32_t seek_preroll_frames;
} ogm_mp3_info_t;

/* Indexes the file, which the caller owns for the lifetime of the decoder.
 * Call ogm_mp3_reset before decoding the first frame. */
int ogm_mp3_open(FILE *file, ogm_mp3_t **out);
void ogm_mp3_close(ogm_mp3_t *mp3);
const ogm_mp3_info_t *ogm_mp3_info(const ogm_mp3_t *mp3);
void ogm_mp3_reset(ogm_mp3_t *mp3);
int ogm_mp3_read_frame(ogm_mp3_t *mp3, uint32_t frame,
                       int16_t out[OGM_MP3_MAX_FRAME_SAMPLES]);

/* The decoded PCM is mono. Budget failures report the trimmed size without
 * returning PCM. */
int ogm_mp3_decode_file(FILE *file, size_t max_samples, int16_t **out,
                        uint32_t *samples, uint32_t *hz,
                        size_t *needed_samples);
int ogm_mp3_decode_all(const uint8_t *buf, size_t n, int16_t **out,
                       uint32_t *samples, uint32_t *hz);

#endif
