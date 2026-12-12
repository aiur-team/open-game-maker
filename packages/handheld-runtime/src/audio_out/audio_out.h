#ifndef OGM_AUDIO_OUT_H
#define OGM_AUDIO_OUT_H

#include <stdbool.h>
#include <stdint.h>

typedef struct ogm_audio_out ogm_audio_out_t;

// The callback fills interleaved stereo samples, including silence on underrun.
// Its state must remain live until close joins the writer.
typedef void (*ogm_audio_pull)(void *user, int16_t *samples, int frames);

// Returns a null sink if OSS is unavailable. The caller configures its mixer
// with the negotiated rate before starting the writer.
ogm_audio_out_t *ogm_audio_out_open(const char *kind, const char *device,
                                    unsigned *sample_rate);
bool ogm_audio_out_start(ogm_audio_out_t *out, ogm_audio_pull pull, void *user);
void ogm_audio_out_close(ogm_audio_out_t *out);

#endif
