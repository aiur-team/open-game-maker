#define _POSIX_C_SOURCE 200809L

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include "mix.h"
#include "mp3.h"
#include "stream.h"

#define CHECK(condition)                                                       \
  do {                                                                         \
    if (!(condition)) {                                                        \
      fprintf(stderr, "mix_test:%d: %s\n", __LINE__, #condition);              \
      exit(1);                                                                 \
    }                                                                          \
  } while (0)

static void check_frames(const int16_t *actual, const int16_t *expected,
                         size_t frames) {
  for (size_t i = 0; i < frames * 2; i++) {
    if (actual[i] != expected[i]) {
      fprintf(stderr, "mix_test: frame %zu channel %zu: got %d, expected %d\n",
              i / 2, i % 2, actual[i], expected[i]);
      exit(1);
    }
  }
}

static void test_playback(void) {
  ogm_mix_t *mix = ogm_mix_create(8);
  CHECK(mix && ogm_mix_hz(mix) == 8);
  size_t attempted = 0;
  const float pcm[] = {-.5f, .25f, .5f, -.25f};
  CHECK(ogm_mix_load_pcm(mix, "blip", pcm, 4, 8, &attempted) == OGM_EAUDIO_OK);
  CHECK(ogm_mix_play(mix, "missing", 1, 1, 0, OGM_AUDIO_VOICE_BUS, 0) == 0);
  CHECK(ogm_mix_play(mix, "blip", 1, 1, 0, OGM_AUDIO_VOICE_BUS, 0));

  int16_t output[8];
  const int16_t stereo[] = {-16384, -16384, 8192,  8192,
                            16384,  16384,  -8192, -8192};
  ogm_mix_render(mix, output, 4);
  check_frames(output, stereo, 4);
  CHECK(ogm_mix_stats(mix).voices == 0);
  CHECK(ogm_mix_stats(mix).sfx_bytes == sizeof(stereo) / 2);

  CHECK(ogm_mix_play(mix, "blip", 1, 2, 1, OGM_AUDIO_VOICE_BUS, .75));
  const int16_t panned[] = {0, 0, 0, 0, 0, -16384, 0, 16384};
  ogm_mix_render(mix, output, 4);
  check_frames(output, panned, 4);
  CHECK(ogm_mix_frames(mix) == 8);
  CHECK(ogm_mix_stats(mix).voices == 0);
  ogm_mix_destroy(mix);
}

static void test_interpolation_and_clipping(void) {
  ogm_mix_t *mix = ogm_mix_create(8);
  CHECK(mix);
  const float pcm[] = {-2, 2};
  size_t attempted;
  CHECK(ogm_mix_load_pcm(mix, "square", pcm, 2, 4, &attempted) ==
        OGM_EAUDIO_OK);
  CHECK(ogm_mix_play(mix, "square", 1, 1, 0, OGM_AUDIO_VOICE_BUS, 0));
  int16_t output[8];
  const int16_t interpolated[] = {-32767, -32767, -1,    -1,
                                  32767,  32767,  32767, 32767};
  ogm_mix_render(mix, output, 4);
  check_frames(output, interpolated, 4);

  for (unsigned i = 0; i < 8; i++)
    CHECK(ogm_mix_play(mix, "square", 1, 2, 0, OGM_AUDIO_VOICE_BUS, 0));
  ogm_mix_render(mix, output, 2);
  const int16_t clipped[] = {-32767, -32767, 32767, 32767};
  check_frames(output, clipped, 2);
  ogm_mix_destroy(mix);
}

static void test_priority_and_bus_gain(void) {
  ogm_mix_t *mix = ogm_mix_create(8);
  CHECK(mix);
  const float pcm[] = {.5f};
  size_t attempted;
  CHECK(ogm_mix_load_pcm(mix, "short", pcm, 1, 8, &attempted) == OGM_EAUDIO_OK);
  CHECK(ogm_mix_play(mix, "short", 1, 1, 0, OGM_AUDIO_VOICE_BUS, 0));
  const uint32_t oldest_sfx =
      ogm_mix_play(mix, "short", 1, 1, 0, OGM_AUDIO_SFX_BUS, 0);
  CHECK(oldest_sfx);
  for (unsigned i = 0; i < 6; i++)
    CHECK(ogm_mix_play(mix, "short", 1, 1, 0, OGM_AUDIO_SFX_BUS, 0));
  CHECK(ogm_mix_play(mix, "short", 1, 1, 0, OGM_AUDIO_AMB_BUS, 0) == 0);
  CHECK(ogm_mix_play(mix, "short", 1, 1, 0, OGM_AUDIO_SFX_BUS, 0));
  ogm_mix_stop(mix, oldest_sfx);
  CHECK(ogm_mix_stats(mix).voices == 8);
  ogm_mix_stop_all(mix);
  CHECK(ogm_mix_stats(mix).voices == 0);
  CHECK(ogm_mix_stats(mix).sfx_bytes == sizeof(int16_t));

  ogm_mix_set_gain(mix, OGM_AUDIO_MASTER_GAIN, .5);
  ogm_mix_set_gain(mix, OGM_AUDIO_SOUND_GAIN, .5);
  ogm_mix_set_gain(mix, OGM_AUDIO_SFX_GAIN, .5);
  CHECK(ogm_mix_play(mix, "short", 1, 1, 0, OGM_AUDIO_SFX_BUS, 0));
  int16_t output[2];
  const int16_t settings[] = {1638, 1638};
  ogm_mix_render(mix, output, 1);
  check_frames(output, settings, 1);
  ogm_mix_destroy(mix);
}

static void test_duck_ramp(void) {
  ogm_mix_t *mix = ogm_mix_create(8);
  CHECK(mix);
  const float pcm[] = {.5f, .5f, .5f, .5f, .5f};
  CHECK(ogm_mix_load_pcm(mix, "music-cut", pcm, 5, 8, NULL) == OGM_EAUDIO_OK);
  CHECK(ogm_mix_play(mix, "music-cut", 1, 1, 0, OGM_AUDIO_MUSIC_BUS, 0));
  ogm_mix_duck(mix, 0, 1. / 6.);

  int16_t output[10];
  const int16_t ramp[] = {7373, 7373, 5529, 5529, 3686, 3686, 1843, 1843, 0, 0};
  ogm_mix_render(mix, output, 5);
  check_frames(output, ramp, 5);

  CHECK(ogm_mix_play(mix, "music-cut", 1, 1, 0, OGM_AUDIO_MUSIC_BUS, 0));
  ogm_mix_duck(mix, 1, 0);
  ogm_mix_render(mix, NULL, 4);
  ogm_mix_render(mix, output, 1);
  check_frames(output, ramp, 1);
  CHECK(ogm_mix_stats(mix).voices == 0);
  CHECK(ogm_mix_frames(mix) == 10);
  ogm_mix_destroy(mix);
}

static void test_replacement_and_budget(const char *path) {
  ogm_mix_t *mix = ogm_mix_create(0);
  CHECK(mix && ogm_mix_hz(mix) == OGM_AUDIO_HZ);
  const size_t capacity = OGM_SFX_BYTES / sizeof(int16_t);
  float *pcm = calloc(capacity, sizeof(*pcm));
  CHECK(pcm);
  pcm[0] = .5f;
  size_t attempted;
  CHECK(ogm_mix_load_pcm(mix, "effect", pcm, capacity, OGM_AUDIO_HZ,
                         &attempted) == OGM_EAUDIO_OK);
  const uint32_t voice =
      ogm_mix_play(mix, "effect", 1, 1, 0, OGM_AUDIO_VOICE_BUS, 0);
  CHECK(voice);
  const float replacement[] = {-.5f};
  CHECK(ogm_mix_load_pcm(mix, "effect", replacement, 1, OGM_AUDIO_HZ,
                         &attempted) == OGM_EAUDIO_BUDGET);
  CHECK(attempted == OGM_SFX_BYTES + sizeof(int16_t));
  CHECK(ogm_mix_stats(mix).sfx_bytes == OGM_SFX_BYTES);

  int16_t output[2];
  const int16_t current[] = {16384, 16384};
  ogm_mix_render(mix, output, 1);
  check_frames(output, current, 1);
  ogm_mix_stop(mix, voice);

  CHECK(ogm_mix_load_pcm(mix, "effect", replacement, 1, OGM_AUDIO_HZ,
                         &attempted) == OGM_EAUDIO_BUDGET);
  CHECK(attempted == OGM_SFX_BYTES + sizeof(int16_t));
  FILE *mp3 = fopen(path, "rb");
  CHECK(mp3);
  CHECK(ogm_mix_load(mix, "effect", mp3, &attempted) == OGM_EAUDIO_BUDGET);
  CHECK(attempted > OGM_SFX_BYTES);
  CHECK(ogm_mix_stats(mix).sfx_bytes == OGM_SFX_BYTES);
  CHECK(ogm_mix_play(mix, "effect", 1, 1, 0, OGM_AUDIO_VOICE_BUS, 0));
  ogm_mix_render(mix, output, 1);
  check_frames(output, current, 1);
  ogm_mix_destroy(mix);

  mix = ogm_mix_create(0);
  CHECK(mix);
  CHECK(ogm_mix_load_pcm(mix, "effect", replacement, 1, OGM_AUDIO_HZ, NULL) ==
        OGM_EAUDIO_OK);
  CHECK(ogm_mix_play(mix, "effect", 1, 1, 0, OGM_AUDIO_VOICE_BUS, 0));
  CHECK(ogm_mix_load_pcm(mix, "effect", pcm, 1, OGM_AUDIO_HZ, &attempted) ==
        OGM_EAUDIO_OK);
  CHECK(ogm_mix_stats(mix).sfx_bytes == 2 * sizeof(int16_t));
  const int16_t retiring[] = {-16384, -16384};
  ogm_mix_render(mix, output, 1);
  check_frames(output, retiring, 1);
  CHECK(ogm_mix_stats(mix).sfx_bytes == sizeof(int16_t));

  free(pcm);
  ogm_mix_destroy(mix);
}

static FILE *copy_tone(const char *path, long offset) {
  FILE *source = fopen(path, "rb");
  FILE *copy = tmpfile();
  CHECK(source && copy && fseek(source, offset, SEEK_SET) == 0);
  unsigned char bytes[4096];
  size_t count;
  while ((count = fread(bytes, 1, sizeof(bytes), source)) != 0)
    CHECK(fwrite(bytes, 1, count, copy) == count);
  CHECK(!ferror(source));
  fclose(source);
  return copy;
}

static void test_trim(const char *path) {
  FILE *tagged = fopen(path, "rb");
  FILE *untagged = copy_tone(path, 253);
  CHECK(tagged);
  int16_t *trimmed, *raw;
  uint32_t len, raw_len, hz;
  CHECK(ogm_mp3_decode_file(tagged, 220500, &trimmed, &len, &hz, NULL) ==
        OGM_EAUDIO_OK);
  CHECK(len == 220500 && hz == OGM_AUDIO_HZ);
  CHECK(ogm_mp3_decode_file(untagged, 221760, &raw, &raw_len, &hz, NULL) ==
        OGM_EAUDIO_OK);
  CHECK(raw_len == 221760 && hz == OGM_AUDIO_HZ);
  CHECK(!memcmp(trimmed, raw + 1105, len * sizeof(*trimmed)));
  free(trimmed);
  free(raw);
  fclose(tagged);
  fclose(untagged);
}

static void test_low_bitrate_loop(const char *path) {
  /* This frame needs 232 bytes of history. The previous four hold 157. */
  enum { START = 32879, LENGTH = 1152 };
  FILE *file = fopen(path, "rb");
  CHECK(file);
  ogm_stream_t *stream;
  CHECK(ogm_stream_open(file, OGM_AUDIO_HZ, true, (double)START / OGM_AUDIO_HZ,
                        (double)(START + LENGTH) / OGM_AUDIO_HZ, false,
                        &stream) == OGM_EAUDIO_OK);
  int16_t sample, first[LENGTH], repeat[LENGTH];
  for (int i = 0; i < START; i++)
    CHECK(ogm_stream_next(stream, &sample));
  bool audible = false;
  for (int i = 0; i < LENGTH; i++) {
    CHECK(ogm_stream_next(stream, &first[i]));
    audible |= first[i] != 0;
  }
  CHECK(audible);
  for (int i = 0; i < LENGTH; i++)
    CHECK(ogm_stream_next(stream, &repeat[i]));
  CHECK(memcmp(first, repeat, sizeof(first)) == 0);
  ogm_stream_close(stream);
}

static void test_rejected_crossfade(const char *path) {
  ogm_mix_t *mix = ogm_mix_create(0);
  ogm_mix_t *reference = ogm_mix_create(0);
  CHECK(mix && reference);
  ogm_mix_t *mixes[] = {mix, reference};
  for (size_t i = 0; i < 2; i++) {
    CHECK(ogm_mix_music(mixes[i], copy_tone(path, 0), .25, 0, false, 0, 0,
                        false) == OGM_EAUDIO_OK);
    CHECK(ogm_mix_music(mixes[i], copy_tone(path, 0), 1, .5, false, 0, 0,
                        false) == OGM_EAUDIO_OK);
    ogm_mix_render(mixes[i], NULL, 64);
  }

  CHECK(ogm_mix_music(mix, copy_tone(path, 0), 1, .5, true, 2, 1, false) ==
        OGM_EAUDIO_OPTION);
  CHECK(ogm_mix_stats(mix).streams == 2);
  ogm_mix_render(mix, NULL, OGM_AUDIO_HZ / 2);
  ogm_mix_render(reference, NULL, OGM_AUDIO_HZ / 2);
  CHECK(ogm_mix_stats(mix).streams == 1);
  int16_t actual[32], expected[32];
  ogm_mix_render(mix, actual, 16);
  ogm_mix_render(reference, expected, 16);
  check_frames(actual, expected, 16);
  ogm_mix_destroy(reference);
  ogm_mix_destroy(mix);
}

static void test_music_read_failure(const char *path) {
  FILE *file = copy_tone(path, 0);
  ogm_mix_t *mix = ogm_mix_create(0);
  CHECK(mix);
  int fd = fileno(file);
  CHECK(ogm_mix_music(mix, copy_tone(path, 0), 1, 0, false, 0, 0, false) ==
        OGM_EAUDIO_OK);
  CHECK(ogm_mix_music(mix, file, 1, .5, false, 0, 0, false) == OGM_EAUDIO_OK);
  CHECK(ogm_mix_stats(mix).streams == 2);
  CHECK(ogm_mix_stats(mix).music_playing);
  CHECK(ftruncate(fd, 0) == 0);
  ogm_mix_render(mix, NULL, 1);
  CHECK(ogm_mix_stats(mix).streams == 1);
  CHECK(!ogm_mix_stats(mix).music_playing);
  ogm_mix_render(mix, NULL, OGM_AUDIO_HZ / 2);
  CHECK(ogm_mix_stats(mix).streams == 0);
  ogm_mix_destroy(mix);
}

int main(int argc, char **argv) {
  CHECK(argc == 3);
  test_playback();
  test_interpolation_and_clipping();
  test_priority_and_bus_gain();
  test_duck_ramp();
  test_replacement_and_budget(argv[1]);
  test_trim(argv[1]);
  test_low_bitrate_loop(argv[2]);
  test_rejected_crossfade(argv[1]);
  test_music_read_failure(argv[1]);
  return 0;
}
