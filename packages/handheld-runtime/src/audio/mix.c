#include "mix.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

#include "mp3.h"
#include "stream.h"

enum {
  VOICE_COUNT = 8,
  BUS_COUNT = OGM_AUDIO_MUSIC_BUS + 1,
  GAIN_COUNT = OGM_AUDIO_MUSIC_GAIN + 1,
  GAIN_ONE = 1 << 15,
  POSITION_ONE = 1 << 16,
  // Even eight voices and both music tracks cannot overflow an int32 sum
  // when each contribution is bounded to this multiple of full scale.
  MAX_GAIN = 256,
};

static const double bus_defaults[BUS_COUNT] = {
    [OGM_AUDIO_AMB_BUS] = .6,
    [OGM_AUDIO_SFX_BUS] = .8,
    [OGM_AUDIO_VOICE_BUS] = 1,
    [OGM_AUDIO_MUSIC_BUS] = .45,
};

typedef struct mix_clip {
  struct mix_clip *next;
  int16_t *pcm;
  uint32_t len;
  uint32_t hz;
  unsigned voices;
  bool cached;
  char id[];
} mix_clip_t;

typedef struct {
  mix_clip_t *clip;
  uint64_t position;
  uint32_t step;
  uint64_t start_frame;
  uint64_t sequence;
  double volume;
  int32_t pan;
  int32_t left;
  int32_t right;
  ogm_audio_bus_t bus;
} mix_voice_t;

typedef struct {
  int64_t level;
  int64_t step;
  int32_t target;
  uint32_t remaining;
} mix_ramp_t;

typedef struct {
  ogm_stream_t *stream;
  double volume;
  int32_t gain;
  mix_ramp_t fade;
} mix_track_t;

struct ogm_mix {
  uint32_t hz;
  uint64_t frames;
  uint64_t sequence;
  size_t sfx_bytes;
  mix_clip_t *clips;
  mix_voice_t voices[VOICE_COUNT];
  double gains[GAIN_COUNT];
  double bus_gains[BUS_COUNT];
  mix_ramp_t duck;
  mix_track_t current;
  mix_track_t retiring;
};

static const int64_t ramp_one = INT64_C(1) << 32;

static double clamp(double value, double low, double high) {
  if (value < low)
    return low;
  if (value > high)
    return high;
  return value;
}

// Floor negative products as well, without relying on signed right shifts.
static int32_t floor_shift(int64_t value, unsigned bits) {
  if (value >= 0)
    return (int32_t)(value >> bits);
  return (int32_t)(-1 - ((-1 - value) >> bits));
}

static int32_t scale(int32_t value, int32_t gain) {
  return floor_shift((int64_t)value * gain, 15);
}

static int32_t quantize_gain(double gain) {
  return (int32_t)round(clamp(gain, -MAX_GAIN, MAX_GAIN) * GAIN_ONE);
}

static uint32_t duration_frames(double seconds, uint32_t hz) {
  return (uint32_t)round(fmin(seconds * hz, UINT32_MAX));
}

static int32_t ramp_level(const mix_ramp_t *ramp) {
  return (int32_t)(ramp->level >> 32);
}

static void ramp_set(mix_ramp_t *ramp, int32_t target, uint32_t frames) {
  const int64_t end = target * ramp_one;
  ramp->target = target;
  ramp->remaining = frames;
  if (frames)
    ramp->step = (end - ramp->level) / frames;
  else
    ramp->level = end;
}

static void ramp_advance(mix_ramp_t *ramp) {
  if (ramp->remaining)
    ramp->level =
        --ramp->remaining ? ramp->level + ramp->step : ramp->target * ramp_one;
}

static void voice_gain(mix_voice_t *voice, double bus_gain) {
  const int32_t gain = quantize_gain(voice->volume * bus_gain);
  voice->left = scale(gain, GAIN_ONE - (voice->pan > 0 ? voice->pan : 0));
  voice->right = scale(gain, GAIN_ONE + (voice->pan < 0 ? voice->pan : 0));
}

static void refresh_gains(ogm_mix_t *mix) {
  for (unsigned bus = 0; bus < BUS_COUNT; bus++) {
    const double group =
        bus == OGM_AUDIO_MUSIC_BUS ? 1 : mix->gains[OGM_AUDIO_SOUND_GAIN];
    mix->bus_gains[bus] = bus_defaults[bus] *
                          mix->gains[OGM_AUDIO_AMB_GAIN + bus] * group *
                          mix->gains[OGM_AUDIO_MASTER_GAIN];
  }
  for (unsigned i = 0; i < VOICE_COUNT; i++) {
    mix_voice_t *voice = &mix->voices[i];
    if (voice->clip)
      voice_gain(voice, mix->bus_gains[voice->bus]);
  }
  mix->current.gain =
      quantize_gain(mix->current.volume * mix->bus_gains[OGM_AUDIO_MUSIC_BUS]);
  mix->retiring.gain =
      quantize_gain(mix->retiring.volume * mix->bus_gains[OGM_AUDIO_MUSIC_BUS]);
}

ogm_mix_t *ogm_mix_create(uint32_t hz) {
  ogm_mix_t *mix = calloc(1, sizeof(*mix));
  if (!mix)
    return NULL;
  mix->hz = hz ? hz : OGM_AUDIO_HZ;
  for (unsigned i = 0; i < GAIN_COUNT; i++)
    mix->gains[i] = 1;
  refresh_gains(mix);
  ramp_set(&mix->duck, GAIN_ONE, 0);
  return mix;
}

uint32_t ogm_mix_hz(const ogm_mix_t *mix) { return mix->hz; }

uint64_t ogm_mix_frames(const ogm_mix_t *mix) { return mix->frames; }

static size_t clip_bytes(const mix_clip_t *clip) {
  return (size_t)clip->len * sizeof(*clip->pcm);
}

static void release_clip(ogm_mix_t *mix, mix_clip_t *clip) {
  if (clip->cached || clip->voices)
    return;
  mix->sfx_bytes -= clip_bytes(clip);
  free(clip->pcm);
  free(clip);
}

static void voice_stop(ogm_mix_t *mix, mix_voice_t *voice) {
  if (!voice->clip)
    return;
  voice->clip->voices--;
  release_clip(mix, voice->clip);
  voice->clip = NULL;
}

static void track_close(mix_track_t *track) {
  if (track->stream)
    ogm_stream_close(track->stream);
  *track = (mix_track_t){0};
}

static void track_fade_out(mix_track_t *track, uint32_t duration) {
  if (!duration || !track->fade.level)
    track_close(track);
  else
    ramp_set(&track->fade, 0, duration);
}

void ogm_mix_stop_all(ogm_mix_t *mix) {
  for (unsigned i = 0; i < VOICE_COUNT; i++)
    voice_stop(mix, &mix->voices[i]);
  track_close(&mix->current);
  track_close(&mix->retiring);
}

void ogm_mix_destroy(ogm_mix_t *mix) {
  if (!mix)
    return;
  ogm_mix_stop_all(mix);
  while (mix->clips) {
    mix_clip_t *clip = mix->clips;
    mix->clips = clip->next;
    clip->cached = false;
    release_clip(mix, clip);
  }
  free(mix);
}

static mix_clip_t **clip_slot(ogm_mix_t *mix, const char *id) {
  mix_clip_t **slot = &mix->clips;
  while (*slot && strcmp((*slot)->id, id))
    slot = &(*slot)->next;
  return slot;
}

static size_t retained_bytes(const ogm_mix_t *mix, const mix_clip_t *old) {
  // Playing voices can finish from the old PCM. Its storage counts until the
  // last reference drops, even after future plays switch to the new clip.
  return mix->sfx_bytes - (old && !old->voices ? clip_bytes(old) : 0);
}

static void report_attempt(size_t retained, size_t samples, size_t *attempted) {
  if (attempted)
    *attempted = samples > (SIZE_MAX - retained) / sizeof(int16_t)
                     ? SIZE_MAX
                     : retained + samples * sizeof(int16_t);
}

static int install_clip(ogm_mix_t *mix, mix_clip_t **slot, const char *id,
                        int16_t *pcm, uint32_t len, uint32_t hz) {
  const size_t id_bytes = strlen(id) + 1;
  mix_clip_t *clip = id_bytes > SIZE_MAX - sizeof(*clip)
                         ? NULL
                         : malloc(sizeof(*clip) + id_bytes);
  if (!clip) {
    free(pcm);
    return OGM_EAUDIO_MEMORY;
  }
  *clip = (mix_clip_t){.pcm = pcm, .len = len, .hz = hz, .cached = true};
  memcpy(clip->id, id, id_bytes);
  if (*slot) {
    mix_clip_t *old = *slot;
    clip->next = old->next;
    old->cached = false;
    release_clip(mix, old);
  }
  *slot = clip;
  mix->sfx_bytes += clip_bytes(clip);
  return OGM_EAUDIO_OK;
}

int ogm_mix_load(ogm_mix_t *mix, const char *id, FILE *file,
                 size_t *attempted_bytes) {
  if (!file)
    return OGM_EAUDIO_IO;
  if (!id || !*id) {
    fclose(file);
    return OGM_EAUDIO_OPTION;
  }
  mix_clip_t **slot = clip_slot(mix, id);
  const size_t retained = retained_bytes(mix, *slot);
  const size_t room = (OGM_SFX_BYTES - retained) / sizeof(int16_t);
  int16_t *pcm = NULL;
  uint32_t len = 0, hz = 0;
  size_t needed = 0;
  const int status = ogm_mp3_decode_file(file, room, &pcm, &len, &hz, &needed);
  fclose(file);
  report_attempt(retained, needed, attempted_bytes);
  if (status != OGM_EAUDIO_OK)
    return status;
  return install_clip(mix, slot, id, pcm, len, hz);
}

static int16_t quantize_sample(float value) {
  if (isnan(value))
    return 0;
  return (int16_t)clamp(round((double)value * GAIN_ONE), INT16_MIN, INT16_MAX);
}

int ogm_mix_load_pcm(ogm_mix_t *mix, const char *id, const float *pcm,
                     size_t samples, uint32_t hz, size_t *attempted_bytes) {
  if (!id || !*id || !pcm || !samples || !hz)
    return OGM_EAUDIO_OPTION;
  mix_clip_t **slot = clip_slot(mix, id);
  const size_t retained = retained_bytes(mix, *slot);
  report_attempt(retained, samples, attempted_bytes);
  if (samples > (OGM_SFX_BYTES - retained) / sizeof(int16_t) ||
      samples > UINT32_MAX)
    return OGM_EAUDIO_BUDGET;
  int16_t *decoded = malloc(samples * sizeof(*decoded));
  if (!decoded)
    return OGM_EAUDIO_MEMORY;
  for (size_t i = 0; i < samples; i++)
    decoded[i] = quantize_sample(pcm[i]);
  return install_clip(mix, slot, id, decoded, (uint32_t)samples, hz);
}

static unsigned bus_priority(ogm_audio_bus_t bus) {
  return bus == OGM_AUDIO_MUSIC_BUS ? OGM_AUDIO_AMB_BUS : (unsigned)bus;
}

static mix_voice_t *voice_slot(ogm_mix_t *mix, ogm_audio_bus_t bus) {
  mix_voice_t *oldest = NULL;
  for (unsigned i = 0; i < VOICE_COUNT; i++) {
    mix_voice_t *voice = &mix->voices[i];
    if (!voice->clip)
      return voice;
    if (bus_priority(voice->bus) <= bus_priority(bus) &&
        (!oldest || voice->sequence < oldest->sequence))
      oldest = voice;
  }
  return oldest;
}

static mix_voice_t *find_voice(ogm_mix_t *mix, uint32_t id) {
  for (unsigned i = 0; i < VOICE_COUNT; i++) {
    mix_voice_t *voice = &mix->voices[i];
    if (voice->clip && (uint32_t)voice->sequence == id)
      return voice;
  }
  return NULL;
}

uint32_t ogm_mix_play(ogm_mix_t *mix, const char *id, double vol, double rate,
                      double pan, ogm_audio_bus_t bus, double at) {
  if (!id || (unsigned)bus >= BUS_COUNT || !isfinite(vol) || !isfinite(rate) ||
      rate <= 0 || !isfinite(pan) || !isfinite(at))
    return 0;
  mix_clip_t *clip = *clip_slot(mix, id);
  if (!clip)
    return 0;
  mix_voice_t *voice = voice_slot(mix, bus);
  if (!voice)
    return 0;
  voice_stop(mix, voice);

  const double step = (double)clip->hz * rate * POSITION_ONE / mix->hz;
  const double start = round(at * mix->hz);
  uint32_t voice_id;
  do {
    voice_id = (uint32_t)++mix->sequence;
  } while (!voice_id || find_voice(mix, voice_id));
  *voice = (mix_voice_t){
      .clip = clip,
      .step = (uint32_t)round(clamp(step, 1, UINT32_MAX)),
      .start_frame =
          start >= 0x1p64 ? UINT64_MAX : (start > 0 ? (uint64_t)start : 0),
      .sequence = mix->sequence,
      .volume = clamp(vol, -MAX_GAIN, MAX_GAIN),
      .pan = (int32_t)round(clamp(pan, -1, 1) * GAIN_ONE),
      .bus = bus,
  };
  voice_gain(voice, mix->bus_gains[bus]);
  clip->voices++;
  return voice_id;
}

void ogm_mix_stop(ogm_mix_t *mix, uint32_t id) {
  mix_voice_t *voice = find_voice(mix, id);
  if (voice)
    voice_stop(mix, voice);
}

int ogm_mix_music(ogm_mix_t *mix, FILE *file, double vol, double fade,
                  bool has_loop, double loop_start, double loop_end,
                  bool skip_intro) {
  if (!isfinite(vol) || !isfinite(fade) || fade < 0) {
    if (file)
      fclose(file);
    return OGM_EAUDIO_OPTION;
  }
  const uint32_t duration = duration_frames(fade, mix->hz);
  if (!file) {
    track_fade_out(&mix->current, duration);
    track_fade_out(&mix->retiring, duration);
    return OGM_EAUDIO_OK;
  }
  // Index the replacement before changing playback. Its decoder starts on the
  // first render, after the quieter track has been released.
  ogm_stream_t *stream = NULL;
  const int status = ogm_stream_open(file, mix->hz, has_loop, loop_start,
                                     loop_end, skip_intro, &stream);
  if (status != OGM_EAUDIO_OK)
    return status;

  if (mix->current.stream && mix->retiring.stream) {
    const int32_t incoming =
        scale(mix->current.gain, ramp_level(&mix->current.fade));
    const int32_t outgoing =
        scale(mix->retiring.gain, ramp_level(&mix->retiring.fade));
    if (abs(incoming) >= abs(outgoing)) {
      track_close(&mix->retiring);
    } else {
      track_close(&mix->current);
      mix->current = mix->retiring;
      mix->retiring = (mix_track_t){0};
    }
  }
  if (mix->current.stream)
    mix->retiring = mix->current;
  track_fade_out(&mix->retiring, duration);
  const double volume = clamp(vol, -MAX_GAIN, MAX_GAIN);
  mix->current = (mix_track_t){
      .stream = stream,
      .volume = volume,
      .gain = quantize_gain(volume * mix->bus_gains[OGM_AUDIO_MUSIC_BUS]),
  };
  ramp_set(&mix->current.fade, GAIN_ONE, duration);
  return OGM_EAUDIO_OK;
}

void ogm_mix_set_gain(ogm_mix_t *mix, ogm_audio_gain_t target, double gain) {
  if ((unsigned)target >= GAIN_COUNT || !isfinite(gain))
    return;
  mix->gains[target] = clamp(gain, -MAX_GAIN, MAX_GAIN);
  refresh_gains(mix);
}

void ogm_mix_duck(ogm_mix_t *mix, double amount, double time_constant) {
  if (!isfinite(amount) || !isfinite(time_constant) || time_constant < 0)
    return;
  const uint32_t duration = duration_frames(3 * time_constant, mix->hz);
  ramp_set(&mix->duck, quantize_gain(clamp(amount, 0, 1)), duration);
}

ogm_audio_stats_t ogm_mix_stats(const ogm_mix_t *mix) {
  ogm_audio_stats_t stats = {
      .sfx_bytes = mix->sfx_bytes,
      .streams = (mix->current.stream != NULL) + (mix->retiring.stream != NULL),
      .music_playing = mix->current.stream != NULL,
  };
  for (unsigned i = 0; i < VOICE_COUNT; i++)
    stats.voices += mix->voices[i].clip != NULL;
  return stats;
}

static int32_t voice_sample(ogm_mix_t *mix, mix_voice_t *voice) {
  const uint32_t index = (uint32_t)(voice->position >> 16);
  const uint32_t fraction = (uint32_t)voice->position & (POSITION_ONE - 1);
  const mix_clip_t *clip = voice->clip;
  const int32_t a = clip->pcm[index];
  const int32_t b = index + 1 < clip->len ? clip->pcm[index + 1] : a;
  const int32_t sample = a + floor_shift((int64_t)(b - a) * fraction, 16);
  voice->position += voice->step;
  if (voice->position >> 16 >= clip->len)
    voice_stop(mix, voice);
  return sample;
}

static int32_t track_sample(mix_track_t *track, int32_t duck) {
  if (!track->stream)
    return 0;
  const int32_t gain =
      scale(track->gain, scale(duck, ramp_level(&track->fade)));
  int16_t pcm;
  if (!ogm_stream_next(track->stream, &pcm)) {
    fputs("ogm audio: could not decode streaming MP3 frame\n", stderr);
    track_close(track);
    return 0;
  }
  const int32_t sample = scale(pcm, gain);
  ramp_advance(&track->fade);
  if (!track->fade.remaining && !track->fade.target)
    track_close(track);
  return sample;
}

static int16_t clamp_output(int32_t sample) {
  if (sample > INT16_MAX)
    return INT16_MAX;
  if (sample < -INT16_MAX)
    return -INT16_MAX;
  return (int16_t)sample;
}

void ogm_mix_render(ogm_mix_t *mix, int16_t *out, int frames) {
  for (int i = 0; i < frames; i++) {
    const int32_t duck = ramp_level(&mix->duck);
    int32_t left =
        track_sample(&mix->current, duck) + track_sample(&mix->retiring, duck);
    int32_t right = left;
    for (unsigned j = 0; j < VOICE_COUNT; j++) {
      mix_voice_t *voice = &mix->voices[j];
      if (!voice->clip || voice->start_frame > mix->frames)
        continue;
      const int32_t sample = voice_sample(mix, voice);
      if (voice->bus == OGM_AUDIO_MUSIC_BUS) {
        left += scale(sample, scale(voice->left, duck));
        right += scale(sample, scale(voice->right, duck));
      } else {
        left += scale(sample, voice->left);
        right += scale(sample, voice->right);
      }
    }
    if (out) {
      *out++ = clamp_output(left);
      *out++ = clamp_output(right);
    }
    ramp_advance(&mix->duck);
    mix->frames++;
  }
}
