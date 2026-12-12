#ifndef OGM_AUDIO_MIX_H
#define OGM_AUDIO_MIX_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>

#ifndef OGM_AUDIO_HZ
#define OGM_AUDIO_HZ 22050
#endif
#ifndef OGM_SFX_BYTES
#define OGM_SFX_BYTES (4 * 1024 * 1024)
#endif

typedef struct ogm_mix ogm_mix_t;

typedef enum {
  OGM_AUDIO_AMB_BUS,
  OGM_AUDIO_SFX_BUS,
  OGM_AUDIO_VOICE_BUS,
  OGM_AUDIO_MUSIC_BUS,
} ogm_audio_bus_t;

typedef enum {
  OGM_AUDIO_MASTER_GAIN,
  OGM_AUDIO_SOUND_GAIN,
  OGM_AUDIO_AMB_GAIN,
  OGM_AUDIO_SFX_GAIN,
  OGM_AUDIO_VOICE_GAIN,
  OGM_AUDIO_MUSIC_GAIN,
} ogm_audio_gain_t;

typedef struct {
  size_t sfx_bytes;
  unsigned voices;
  unsigned streams;
  // The current track is live. Retiring audio only counts in streams.
  bool music_playing;
} ogm_audio_stats_t;

ogm_mix_t *ogm_mix_create(uint32_t hz);
void ogm_mix_destroy(ogm_mix_t *mix);
uint32_t ogm_mix_hz(const ogm_mix_t *mix);
uint64_t ogm_mix_frames(const ogm_mix_t *mix);

// Load and music return OGM_EAUDIO_* from mp3.h. Both consume the FILE* on
// success and failure. A null music file fades out the current track.
int ogm_mix_load(ogm_mix_t *mix, const char *id, FILE *file,
                 size_t *attempted_bytes);
int ogm_mix_load_pcm(ogm_mix_t *mix, const char *id, const float *pcm,
                     size_t samples, uint32_t hz, size_t *attempted_bytes);
int ogm_mix_music(ogm_mix_t *mix, FILE *file, double vol, double fade,
                  bool has_loop, double loop_start, double loop_end,
                  bool skip_intro);

// at is in absolute seconds on the mixer's clock. A zero result indicates
// that no voice started.
uint32_t ogm_mix_play(ogm_mix_t *mix, const char *id, double vol, double rate,
                      double pan, ogm_audio_bus_t bus, double at);
void ogm_mix_stop(ogm_mix_t *mix, uint32_t id);
void ogm_mix_stop_all(ogm_mix_t *mix);
void ogm_mix_set_gain(ogm_mix_t *mix, ogm_audio_gain_t target, double gain);
void ogm_mix_duck(ogm_mix_t *mix, double amount, double time_constant);
ogm_audio_stats_t ogm_mix_stats(const ogm_mix_t *mix);

// Renders interleaved stereo. A null output advances playback silently.
void ogm_mix_render(ogm_mix_t *mix, int16_t *out, int frames);

#endif
