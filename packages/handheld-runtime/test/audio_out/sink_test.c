#include "audio_out.h"
#include <stddef.h>

static void unused_pull(void *user, int16_t *samples, int frames) {
  (void)user;
  (void)samples;
  (void)frames;
}

int main(void) {
  unsigned rate;
  ogm_audio_out_t *sink = ogm_audio_out_open("null", NULL, &rate);
  if (!sink || rate != 22050 || !ogm_audio_out_start(sink, unused_pull, NULL))
    return 1;
  ogm_audio_out_close(sink);

  sink = ogm_audio_out_open("oss", "/dev/null", &rate);
  if (!sink || rate != 22050 || !ogm_audio_out_start(sink, unused_pull, NULL))
    return 1;
  ogm_audio_out_close(sink);
  return 0;
}
