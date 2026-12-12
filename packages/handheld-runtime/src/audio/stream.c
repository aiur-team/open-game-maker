#include "stream.h"

#include "mp3.h"

#include <math.h>
#include <stdlib.h>

struct ogm_stream {
  FILE *file;
  ogm_mp3_t *mp3;
  const ogm_mp3_info_t *info;
  uint32_t out_hz;
  uint32_t loop_start;
  uint32_t loop_end;
  uint32_t edge_samples;
  uint64_t position; /* Source samples scaled by out_hz. */

  uint32_t frame;
  int16_t pcm[OGM_MP3_MAX_FRAME_SAMPLES];
  int16_t previous_last;
  bool failed;
};

void ogm_stream_close(ogm_stream_t *stream) {
  ogm_mp3_close(stream->mp3);
  fclose(stream->file);
  free(stream);
}

int ogm_stream_open(FILE *file, uint32_t out_hz, bool has_loop,
                    double loop_start, double loop_end, bool skip_intro,
                    ogm_stream_t **out) {
  *out = NULL;
  if (!out_hz || (has_loop && (!isfinite(loop_start) || !isfinite(loop_end) ||
                               loop_start < 0 || loop_end <= loop_start))) {
    fclose(file);
    return OGM_EAUDIO_OPTION;
  }
  ogm_mp3_t *mp3;
  int result = ogm_mp3_open(file, &mp3);
  if (result) {
    fclose(file);
    return result;
  }

  const ogm_mp3_info_t *info = ogm_mp3_info(mp3);
  uint32_t start = 0;
  uint32_t end = info->samples;
  if (has_loop) {
    double duration = (double)info->samples / info->hz;
    start = loop_start >= duration
                ? end
                : (uint32_t)floor(loop_start * info->hz + 0.5);
    if (loop_end < duration)
      end = (uint32_t)floor(loop_end * info->hz + 0.5);
    if (start >= end) {
      ogm_mp3_close(mp3);
      fclose(file);
      return OGM_EAUDIO_OPTION;
    }
  }

  ogm_stream_t *stream = calloc(1, sizeof(*stream));
  if (!stream) {
    ogm_mp3_close(mp3);
    fclose(file);
    return OGM_EAUDIO_MEMORY;
  }
  stream->file = file;
  stream->mp3 = mp3;
  stream->info = info;
  stream->out_hz = out_hz;
  stream->loop_start = start;
  stream->loop_end = end;
  stream->edge_samples =
      (info->hz + 100) / 200; /* Round 5 ms in the source timeline. */
  stream->position = skip_intro ? (uint64_t)start * out_hz : 0;
  stream->frame = UINT32_MAX;
  *out = stream;
  return OGM_EAUDIO_OK;
}

static int16_t read_sample(ogm_stream_t *stream, uint32_t position) {
  if (stream->failed)
    return 0;
  uint64_t raw = (uint64_t)position + stream->info->trim_start;
  uint32_t width = stream->info->frame_samples;
  uint32_t frame = (uint32_t)(raw / width);
  uint32_t sample = (uint32_t)(raw % width);

  if (stream->frame == frame + 1 && sample == width - 1)
    return stream->previous_last;
  if (stream->frame != frame) {
    uint32_t first = stream->frame + 1;
    if (stream->frame == UINT32_MAX || stream->frame > frame) {
      ogm_mp3_reset(stream->mp3);
      uint32_t preroll = stream->info->seek_preroll_frames;
      first = frame > preroll ? frame - preroll : 0;
    }
    for (uint32_t i = first; i <= frame; i++) {
      stream->previous_last = stream->pcm[width - 1];
      if (ogm_mp3_read_frame(stream->mp3, i, stream->pcm)) {
        stream->failed = true;
        return 0;
      }
    }
    stream->frame = frame;
  }
  return stream->pcm[sample];
}

static int32_t smooth_sample(ogm_stream_t *stream, uint32_t position) {
  int32_t sample = read_sample(stream, position);
  if (position < stream->loop_start)
    return sample;

  uint32_t head = position - stream->loop_start;
  uint32_t tail = stream->loop_end - 1 - position;
  int32_t edge = (int32_t)stream->edge_samples;
  if (head < stream->edge_samples)
    sample = sample * (int32_t)head / edge;
  if (tail < stream->edge_samples)
    sample = sample * (int32_t)tail / edge;
  return sample;
}

bool ogm_stream_next(ogm_stream_t *stream, int16_t *sample) {
  uint32_t position = (uint32_t)(stream->position / stream->out_hz);
  uint32_t fraction = (uint32_t)(stream->position % stream->out_hz);
  int32_t value = smooth_sample(stream, position);
  if (fraction && position + 1 < stream->loop_end) {
    int32_t next = smooth_sample(stream, position + 1);
    int64_t product = (int64_t)(next - value) * fraction;
    value += (int32_t)(product / stream->out_hz);
  }

  if (stream->failed)
    return false;

  uint64_t end = (uint64_t)stream->loop_end * stream->out_hz;
  stream->position += stream->info->hz;
  if (stream->position >= end) {
    uint64_t start = (uint64_t)stream->loop_start * stream->out_hz;
    stream->position = start + (stream->position - end) % (end - start);
  }
  *sample = (int16_t)value;
  return true;
}
