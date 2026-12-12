#ifndef OGM_AUDIO_OUT_SINK_H
#define OGM_AUDIO_OUT_SINK_H

#include "audio_out.h"

struct ogm_audio_out {
  bool (*start)(ogm_audio_out_t *out, ogm_audio_pull pull, void *user);
  void (*close)(ogm_audio_out_t *out);
};

ogm_audio_out_t *ogm_audio_null(void);
ogm_audio_out_t *ogm_audio_oss(const char *device, unsigned *sample_rate);

#endif
