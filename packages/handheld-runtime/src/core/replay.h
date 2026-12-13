#ifndef OGM_REPLAY_H
#define OGM_REPLAY_H

#include <stddef.h>
#include <stdint.h>

typedef struct {
  uint32_t tick;
  uint32_t mask;
} ogm_replay_record_t;

typedef struct {
  ogm_replay_record_t *records;
  size_t count;
  size_t next;
  uint32_t mask;
} ogm_replay_t;

int ogm_replay_load(ogm_replay_t *replay, const char *path);
uint32_t ogm_replay_mask(ogm_replay_t *replay, uint32_t tick);
void ogm_replay_free(ogm_replay_t *replay);

#endif
