#ifndef OGM_AUDIO_WAV_H
#define OGM_AUDIO_WAV_H

#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>

typedef struct {
  FILE *file;
  uint32_t bytes;
  bool failed;
} ogm_wav_t;

bool ogm_wav_open(ogm_wav_t *wav, const char *path, uint32_t hz);
void ogm_wav_write(void *user, const int16_t *pcm, int frames);
bool ogm_wav_close(ogm_wav_t *wav);

#endif
