#ifndef OGM_AUDIO_STREAM_H
#define OGM_AUDIO_STREAM_H

#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>

typedef struct ogm_stream ogm_stream_t;

/* Takes ownership of file, including when opening the stream fails. */
int ogm_stream_open(FILE *file, uint32_t out_hz, bool has_loop,
                    double loop_start, double loop_end, bool skip_intro,
                    ogm_stream_t **out);
bool ogm_stream_next(ogm_stream_t *stream, int16_t *sample);
void ogm_stream_close(ogm_stream_t *stream);

#endif
