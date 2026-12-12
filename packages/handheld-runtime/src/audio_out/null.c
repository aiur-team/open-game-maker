#include "sink.h"

#include <stdio.h>
#include <string.h>

ogm_audio_out_t *ogm_audio_null(void) {
  // Headless mixing and WAV dumps are driven by the runtime ticks.
  static ogm_audio_out_t sink;
  return &sink;
}

ogm_audio_out_t *ogm_audio_out_open(const char *kind, const char *device,
                                    unsigned *sample_rate) {
  *sample_rate = 22050;
  if (kind && !strcmp(kind, "oss")) {
    const char *path = device ? device : "/dev/dsp";
    ogm_audio_out_t *out = ogm_audio_oss(path, sample_rate);
    if (out)
      return out;
    fprintf(stderr, "audio: %s unavailable, using null\n", path);
  }
  return ogm_audio_null();
}

bool ogm_audio_out_start(ogm_audio_out_t *out, ogm_audio_pull pull,
                         void *user) {
  return !out->start || out->start(out, pull, user);
}

void ogm_audio_out_close(ogm_audio_out_t *out) {
  if (out && out->close)
    out->close(out);
}
